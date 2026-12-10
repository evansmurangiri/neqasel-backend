// Licensing engine: product rules, activation limit, replacement, audit trail, EA verification.
// Everything lives in MongoDB. Each "limit" rule is enforced inside ONE atomic update, so concurrent
// requests cannot exceed the allowance.
const mongoose = require('mongoose');
const License = require('../models/License');
const Order = require('../models/Order');
const { newKey, hashKey, encrypt, decrypt } = require('./licenseCrypto');

const FAMILY = 'neqasel';
const MAX_ACCOUNTS = 2; // every NeQasel bot: max 2 MT5 accounts per licence
const orderRefFor = (order) => `NQ-${order._id.toString()}`;

class LicenseError extends Error {
  constructor(message, status = 409) { super(message); this.status = status; }
}

const cleanLogin = (v) => String(v ?? '').trim();
const cleanServer = (v) => String(v ?? '').trim();

// ---------------------------------------------------------------- shapes
function shape(lic, { includeKey = false, order } = {}) {
  const o = lic.toObject ? lic.toObject() : lic;
  const out = {
    id: String(o._id),
    orderId: String(o.order),
    orderRef: o.order ? `NQ-${o.order}` : null,
    productKey: o.productKey,
    productName: o.productName,
    status: o.status,
    maxAccounts: o.maxAccounts,
    activeAccounts: o.accounts.length,
    availableSlots: Math.max(0, o.maxAccounts - o.accounts.length),
    issuedAt: o.issuedAt,
    revokedAt: o.revokedAt || null,
    paymentMethod: o.paymentMethod || null,
    accounts: o.accounts.map((a) => ({
      id: String(a._id), login: a.login, server: a.server, label: a.label || null, registeredAt: a.registeredAt,
    })),
  };
  if (includeKey && o.keyEnc) out.licenseKey = decrypt(o.keyEnc);
  return out;
}

// ---------------------------------------------------------------- issuing
/** Idempotent: one licence per paid order, even under concurrent calls (unique index on `order`). */
async function issueForOrder(order, { reference, actor } = {}) {
  const existing = await License.findOne({ order: order._id });
  if (existing) return { license: existing, created: false };

  const raw = newKey();
  try {
    const license = await License.create({
      order: order._id,
      user: order.user,
      productKey: order.productKey,
      productName: order.productName,
      family: FAMILY,
      keyHash: hashKey(raw),
      keyEnc: encrypt(raw),
      maxAccounts: MAX_ACCOUNTS,
      paymentMethod: order.paymentMethod || 'mpesa',
      paymentReference: reference,
      events: [{ type: 'issued', detail: `product=${order.productKey} max_accounts=${MAX_ACCOUNTS}`, actor: actor || 'system' }],
    });
    return { license, created: true };
  } catch (err) {
    if (err.code === 11000) return { license: await License.findOne({ order: order._id }), created: false };
    throw err;
  }
}

// ---------------------------------------------------------------- customer
const myLicenses = async (user) =>
  (await License.find({ user: user._id }).sort({ issuedAt: -1 })).map((l) => shape(l, { includeKey: true }));

async function ownLicense(user, licenseId) {
  if (!mongoose.Types.ObjectId.isValid(licenseId)) throw new LicenseError('License not found.', 404);
  const lic = await License.findOne({ _id: licenseId, user: user._id });
  if (!lic) throw new LicenseError('License not found.', 404);
  return lic;
}

/** Register an MT5 account. The slot check, duplicate check and insert are ONE atomic update. */
async function addAccount(user, licenseId, { login, server, label }, actor) {
  login = cleanLogin(login); server = cleanServer(server);
  if (!login || !server) throw new LicenseError('MT5 login and broker server are required.', 400);
  const lic = await ownLicense(user, licenseId);

  const res = await License.updateOne(
    {
      _id: lic._id,
      status: 'active',
      $expr: { $lt: [{ $size: '$accounts' }, '$maxAccounts'] },
      accounts: { $not: { $elemMatch: { login, server } } },
    },
    {
      $push: {
        accounts: { login, server, label: label || undefined, registeredAt: new Date() },
        events: { type: 'account_registered', login, server, actor: actor || `customer:${user._id}` },
      },
    }
  );
  if (res.modifiedCount === 1) return;

  const now = await License.findById(lic._id);
  if (now.status !== 'active') throw new LicenseError('This license is inactive or revoked.');
  if (now.accounts.some((a) => a.login === login && a.server === server)) throw new LicenseError('This MT5 account is already registered.');
  if (now.accounts.length >= now.maxAccounts) {
    throw new LicenseError(`This license already has ${now.maxAccounts} active accounts. Use Replace to move it to a different account.`);
  }
  throw new LicenseError('Could not register the account. Please try again.');
}

/**
 * Accounts are PERMANENT for customers: there is no replace/remove. Once a licence holds its 2 accounts
 * they cannot be changed by the customer, so a licence cannot be passed around between people.
 *
 * Support-only exception (a broker closed the account, a typo ...): an ADMIN can re-point one registered
 * account to a new one. Atomic, requires a reason, and is written to the replacement history + audit log.
 */
async function adminReassign(licenseId, accountId, { login, server, reason }, actor) {
  login = cleanLogin(login); server = cleanServer(server);
  if (!login || !server) throw new LicenseError('New MT5 login and broker server are required.', 400);
  if (!String(reason || '').trim()) throw new LicenseError('A reason is required (it is kept in the audit log).', 400);
  if (!mongoose.Types.ObjectId.isValid(licenseId) || !mongoose.Types.ObjectId.isValid(accountId)) throw new LicenseError('License not found.', 404);

  const lic = await License.findById(licenseId);
  if (!lic) throw new LicenseError('License not found.', 404);
  const old = lic.accounts.find((a) => String(a._id) === String(accountId));
  if (!old) throw new LicenseError('Account not found on this license.', 404);
  if (old.login === login && old.server === server) throw new LicenseError('The new account is the same as the current one.');

  const res = await License.updateOne(
    {
      _id: lic._id,
      accounts: { $elemMatch: { _id: old._id, login: old.login, server: old.server } },
      $nor: [{ accounts: { $elemMatch: { login, server } } }],
    },
    {
      $set: {
        'accounts.$[el].login': login, 'accounts.$[el].server': server, 'accounts.$[el].registeredAt': new Date(),
      },
      $push: {
        history: { oldLogin: old.login, oldServer: old.server, newLogin: login, newServer: server, reason: String(reason).trim().slice(0, 255) },
        events: { type: 'account_reassigned', login, server, detail: `by admin: ${old.login}@${old.server} -> ${login}@${server}: ${String(reason).trim().slice(0, 200)}`, actor },
      },
    },
    { arrayFilters: [{ 'el._id': old._id }] }
  );
  if (res.modifiedCount === 1) return;
  const now = await License.findById(lic._id);
  if (now.accounts.some((a) => a.login === login && a.server === server)) throw new LicenseError('That MT5 account is already registered on this license.');
  throw new LicenseError('Could not reassign the account. Please refresh and try again.');
}

// ---------------------------------------------------------------- EA verification
/** Used by the EA. `product` absent = "neqasel". Never reveals more than it must. */
async function verify(rawKey, login, server, product) {
  if (!rawKey || !login || !server) return { valid: false, message: 'Missing verification details.' };
  const fam = String(product || FAMILY).trim().toLowerCase();

  const lic = await License.findOne({ keyHash: hashKey(String(rawKey).trim()) });
  if (!lic) return { valid: false, message: 'Invalid license key.' };
  if (lic.status !== 'active') return { valid: false, message: 'License is inactive or revoked.' };
  if (lic.family !== fam) return { valid: false, message: 'This license was not issued for this product.' };

  const l = cleanLogin(login), s = cleanServer(server);
  if (!lic.accounts.some((a) => a.login === l && a.server === s)) {
    return { valid: false, message: 'This MT5 account is not registered to the license.' };
  }
  return { valid: true, message: 'License verified.', product: lic.family };
}

// ---------------------------------------------------------------- admin
async function adminList() {
  const lics = await License.find().sort({ issuedAt: -1 }).limit(500).populate('user', 'name email');
  return lics.map((l) => ({
    ...shape(l),
    customerName: l.user?.name || null,
    customerEmail: l.user?.email || null,
  }));
}

async function adminDetail(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new LicenseError('License not found.', 404);
  const l = await License.findById(id).populate('user', 'name email');
  if (!l) throw new LicenseError('License not found.', 404);
  const o = l.toObject();
  return {
    ...shape(l),
    customerName: l.user?.name || null,
    customerEmail: l.user?.email || null,
    history: (o.history || []).slice().reverse(),
    events: (o.events || []).slice().reverse(),
  };
}

async function setRevoked(id, revoked, actor, reason) {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new LicenseError('License not found.', 404);
  const upd = revoked
    ? { $set: { status: 'revoked', revokedAt: new Date() } }
    : { $set: { status: 'active' }, $unset: { revokedAt: '' } };
  upd.$push = { events: { type: revoked ? 'revoked' : 'reactivated', detail: reason || undefined, actor } };
  const lic = await License.findByIdAndUpdate(id, upd, { new: true });
  if (!lic) throw new LicenseError('License not found.', 404);
  await Order.updateOne({ _id: lic.order }, { $set: { licenseStatus: lic.status } });
  return { id: String(lic._id), status: lic.status };
}

module.exports = {
  FAMILY, MAX_ACCOUNTS, LicenseError, orderRefFor, shape,
  issueForOrder, myLicenses, addAccount, adminReassign, verify,
  adminList, adminDetail, setRevoked,
};
