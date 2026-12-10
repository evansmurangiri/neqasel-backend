const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const AdmZip = require('adm-zip');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const User = require('../models/User');
const ProductFile = require('../models/ProductFile');
const DownloadLog = require('../models/DownloadLog');
const { protect, adminOnly } = require('../middleware/auth');
const Product = require('../models/Product');
const { getProduct, listProducts } = require('../utils/catalog');
const { markOrderPaid, ensureLicense } = require('../utils/orders');
const licensing = require('../utils/licensing');
const Setting = require('../models/Setting');
const License = require('../models/License');
const { FILES_DIR } = require('./download');

const router = express.Router();
router.use(protect, adminOnly); // every admin route requires a logged-in admin

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024, files: 1 } });
const isId = (id) => mongoose.Types.ObjectId.isValid(id);

// ------------------------------------------------------------------ orders & payments
// GET /api/admin/orders?method=paypal|mpesa&status=...&product=...
router.get('/orders', async (req, res) => {
  const q = {};
  if (['mpesa', 'paypal'].includes(req.query.method)) {
    q.paymentMethod = req.query.method === 'mpesa' ? { $in: ['mpesa', null] } : 'paypal';
  }
  if (req.query.status) q.status = String(req.query.status);
  if (typeof req.query.product === 'string' && /^[a-z0-9-]{2,31}$/.test(req.query.product)) q.productKey = req.query.product;

  const orders = await Order.find(q).sort({ createdAt: -1 }).limit(300).populate('user', 'name email');
  res.json({
    success: true,
    orders: orders.map((o) => ({
      id: o._id,
      orderRef: o.orderRef,
      customer: o.user ? { id: o.user._id, name: o.user.name, email: o.user.email } : null,
      productKey: o.productKey,
      productName: o.productName,
      amount: o.amount,
      currency: o.currency || 'KES',
      paymentMethod: o.paymentMethod || 'mpesa',
      status: o.status,
      phone: o.phone,
      mpesaReceiptNumber: o.mpesaReceiptNumber,
      paypalTransactionId: o.paypalTransactionId,
      paypalPayerEmail: o.paypalPayerEmail,
      paypalCustomerNote: o.paypalCustomerNote,
      paypalSubmittedAt: o.paypalSubmittedAt,
      adminNote: o.adminNote,
      reviewedAt: o.reviewedAt,
      licenseId: o.licenseId,
      licenseStatus: o.licenseStatus,
      licenseError: o.licenseError,
      downloadCount: o.downloadCount,
      createdAt: o.createdAt,
      paidAt: o.paidAt,
    })),
  });
});

// POST /api/admin/orders/:id/approve  { receivedAmount, note, transactionId? }  (PayPal only)
router.post('/orders/:id/approve', async (req, res) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'Order not found.' });
    const order = await Order.findOne({ _id: req.params.id, paymentMethod: 'paypal' });
    if (!order) return res.status(404).json({ success: false, message: 'PayPal order not found.' });
    if (!['pending', 'awaiting_verification'].includes(order.status)) {
      return res.status(409).json({ success: false, message: `Order is already ${order.status}.` });
    }

    const received = Number(req.body.receivedAmount);
    if (!Number.isFinite(received) || received < order.amount) {
      return res.status(409).json({
        success: false,
        message: `Received amount must be at least ${order.amount} ${order.currency}. Confirm it in your PayPal account first.`,
      });
    }

    const txn = order.paypalTransactionId || String(req.body.transactionId || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{8,30}$/.test(txn)) {
      return res.status(400).json({ success: false, message: 'A valid PayPal transaction ID is required to approve.' });
    }

    const done = await markOrderPaid(order._id, {
      fromStatuses: ['pending', 'awaiting_verification'],
      set: {
        paypalTransactionId: txn,
        paypalReceivedAmount: received,
        adminNote: String(req.body.note || '').slice(0, 500) || undefined,
        reviewedBy: req.user._id,
        reviewedAt: new Date(),
      },
      approvedBy: req.user.email,
    });
    if (!done) return res.status(409).json({ success: false, message: 'Order was already processed.' });

    res.json({ success: true, status: done.status, licenseId: done.licenseId || null, licenseError: done.licenseError || null });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'That PayPal transaction ID is already used on another order.' });
    console.error('APPROVE ERROR:', err);
    res.status(500).json({ success: false, message: 'Approval failed.' });
  }
});

// POST /api/admin/orders/:id/reject  { note }  (PayPal only)
router.post('/orders/:id/reject', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'Order not found.' });
  const note = String(req.body.note || '').trim().slice(0, 500);
  if (!note) return res.status(400).json({ success: false, message: 'Give the customer a reason for rejecting.' });

  const order = await Order.findOneAndUpdate(
    { _id: req.params.id, paymentMethod: 'paypal', status: { $in: ['pending', 'awaiting_verification'] } },
    { $set: { status: 'rejected', adminNote: note, reviewedBy: req.user._id, reviewedAt: new Date() } },
    { new: true }
  );
  if (!order) return res.status(409).json({ success: false, message: 'Order not found or not awaiting review.' });
  res.json({ success: true, status: order.status });
});

// POST /api/admin/orders/:id/issue-license - retry for a completed order whose licence call failed
router.post('/orders/:id/issue-license', async (req, res) => {
  if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'Order not found.' });
  const order = await Order.findOne({ _id: req.params.id, status: 'completed' });
  if (!order) return res.status(404).json({ success: false, message: 'Completed order not found.' });
  const updated = await ensureLicense(order, req.user.email);
  res.json({ success: !!updated.licenseId, licenseId: updated.licenseId || null, error: updated.licenseError || null });
});

// ------------------------------------------------------------------ licences
const licFail = (res, err) => res.status(err.status || 500).json({ success: false, message: err.status ? err.message : 'Licensing error.' });

router.get('/licenses', async (req, res) => {
  try { res.json({ success: true, licenses: await licensing.adminList() }); } catch (err) { licFail(res, err); }
});

router.get('/licenses/:licenseId', async (req, res) => {
  try { res.json({ success: true, license: await licensing.adminDetail(req.params.licenseId) }); } catch (err) { licFail(res, err); }
});

const toggle = (revoked) => async (req, res) => {
  try {
    const reason = String(req.body.reason || '').slice(0, 255) || undefined;
    const r = await licensing.setRevoked(req.params.licenseId, revoked, `admin:${req.user.email}`, reason);
    res.json({ success: true, ...r });
  } catch (err) { licFail(res, err); }
};
// Support-only: move one registered account to a new MT5 account (e.g. the broker closed it). Reason required.
router.post('/licenses/:licenseId/accounts/:accountId/reassign', async (req, res) => {
  try {
    const { mt5Login, brokerServer, reason } = req.body || {};
    if (!/^\d{3,20}$/.test(String(mt5Login || '').trim()) || !String(brokerServer || '').trim()) {
      return res.status(400).json({ success: false, message: 'Enter the numeric MT5 login and the exact broker server name.' });
    }
    await licensing.adminReassign(req.params.licenseId, req.params.accountId,
      { login: mt5Login, server: brokerServer, reason }, `admin:${req.user.email}`);
    res.json({ success: true, message: 'Account reassigned.' });
  } catch (err) { licFail(res, err); }
});

router.post('/licenses/:licenseId/revoke', toggle(true));
router.post('/licenses/:licenseId/reactivate', toggle(false));

// ------------------------------------------------------------------ downloads
router.get('/downloads', async (req, res) => {
  const logs = await DownloadLog.find().sort({ createdAt: -1 }).limit(300)
    .populate('user', 'name email').populate('order', 'orderRef productName');
  res.json({
    success: true,
    downloads: logs.map((d) => ({
      id: d._id,
      at: d.createdAt,
      success: d.success,
      reason: d.reason,
      ip: d.ip,
      productKey: d.productKey,
      orderRef: d.order?.orderRef || null,
      customer: d.user ? `${d.user.name} <${d.user.email}>` : null,
    })),
  });
});

// ------------------------------------------------------------------ product files (.ex5)
const TEXT_SOURCE_MARKERS = ['#property', '#include', '#import'];

function validateUpload(file) {
  const name = file.originalname || '';
  const ext = path.extname(name).toLowerCase();
  if (!['.ex5', '.zip'].includes(ext)) return 'Only a compiled .ex5 (or a .zip containing compiled files) can be uploaded.';
  if (file.size < 1024) return 'File is too small to be a compiled product.';

  if (ext === '.ex5') {
    const head = file.buffer.subarray(0, 4096);
    const text = head.toString('latin1');
    if (TEXT_SOURCE_MARKERS.some((m) => text.includes(m))) return 'This looks like MQL5 source code, not a compiled .ex5. Source must never be uploaded.';
    let printable = 0;
    for (const b of head) if ((b >= 32 && b < 127) || b === 9 || b === 10 || b === 13) printable++;
    if (printable / head.length > 0.95) return 'This file is plain text, not a compiled .ex5.';
  } else {
    let zip;
    try { zip = new AdmZip(file.buffer); } catch { return 'Corrupt zip file.'; }
    for (const e of zip.getEntries()) {
      if (/\.(mq5|mq4|mqh|mql5|mql4)$/i.test(e.entryName)) return `Zip contains source file "${e.entryName}". Only compiled files may be shipped.`;
      if (e.entryName.includes('..')) return 'Zip contains an unsafe path.';
    }
  }
  return null;
}

router.get('/product-files', async (req, res) => {
  const [files, products] = await Promise.all([ProductFile.find(), listProducts()]);
  res.json({
    success: true,
    files: products.map((p) => {
      const f = files.find((x) => x.productKey === p.key);
      return {
        productKey: p.key,
        productName: p.name,
        active: p.active,
        uploaded: !!f,
        originalName: f?.originalName || null,
        size: f?.size || null,
        sha256: f?.sha256 || null,
        version: f?.version || null,
        uploadedAt: f?.uploadedAt || null,
      };
    }),
  });
});

// POST /api/admin/product-files  multipart: productKey, version?, file
router.post('/product-files', (req, res) => {
  upload.single('file')(req, res, async (uploadErr) => {
    try {
      if (uploadErr) return res.status(400).json({ success: false, message: uploadErr.message });
      const productKey = req.body.productKey;
      if (!(await getProduct(productKey))) return res.status(400).json({ success: false, message: 'Invalid product.' });
      if (!req.file) return res.status(400).json({ success: false, message: 'No file received.' });

      const problem = validateUpload(req.file);
      if (problem) return res.status(400).json({ success: false, message: problem });

      fs.mkdirSync(FILES_DIR, { recursive: true });
      const ext = path.extname(req.file.originalname).toLowerCase();
      const storedName = `${crypto.randomBytes(24).toString('hex')}${ext}`; // unpredictable, server-generated
      fs.writeFileSync(path.join(FILES_DIR, storedName), req.file.buffer, { mode: 0o600 });

      const old = await ProductFile.findOneAndUpdate(
        { productKey },
        {
          $set: {
            originalName: path.basename(req.file.originalname).slice(0, 150),
            storedName,
            sha256: crypto.createHash('sha256').update(req.file.buffer).digest('hex'),
            size: req.file.size,
            version: String(req.body.version || '').slice(0, 40) || undefined,
            uploadedBy: req.user._id,
            uploadedAt: new Date(),
          },
        },
        { upsert: true, new: false }
      );
      if (old && old.storedName !== storedName) {
        fs.unlink(path.join(FILES_DIR, old.storedName), () => {});
      }
      res.status(201).json({ success: true, message: 'Product file uploaded.' });
    } catch (err) {
      console.error('UPLOAD ERROR:', err);
      res.status(500).json({ success: false, message: 'Upload failed.' });
    }
  });
});

// ------------------------------------------------------------------ catalogue: bots & prices
const KEY_RE = /^[a-z0-9][a-z0-9-]{1,30}$/;

// Validates the editable fields. Returns { value } or { error }.
function cleanFields(body, { partial }) {
  const out = {};
  const has = (k) => body[k] !== undefined;

  if (has('name') || !partial) {
    const name = String(body.name || '').trim();
    if (name.length < 2 || name.length > 80) return { error: 'Name must be 2-80 characters.' };
    out.name = name;
  }
  if (has('description')) {
    const d = String(body.description || '').trim();
    if (d.length > 300) return { error: 'Description is limited to 300 characters.' };
    out.description = d;
  }
  if (has('features')) {
    const f = Array.isArray(body.features) ? body.features : String(body.features || '').split('\n');
    const list = f.map((x) => String(x).trim()).filter(Boolean);
    if (list.length > 12 || list.some((x) => x.length > 120)) return { error: 'Max 12 features, 120 characters each.' };
    out.features = list;
  }
  if (has('priceKes') || !partial) {
    const v = Number(body.priceKes);
    if (!Number.isFinite(v) || v < 1 || v > 10000000) return { error: 'KES price must be between 1 and 10,000,000.' };
    out.priceKes = Math.round(v);
  }
  if (has('priceUsd')) {
    if (body.priceUsd === null || body.priceUsd === '') out.priceUsd = null; // PayPal off for this bot
    else {
      const v = Number(body.priceUsd);
      if (!Number.isFinite(v) || v < 0.5 || v > 100000) return { error: 'USD price must be between 0.50 and 100,000 (or empty to disable PayPal).' };
      out.priceUsd = Math.round(v * 100) / 100;
    }
  }
  if (has('theme')) {
    if (!['blue', 'purple', 'green', 'amber'].includes(body.theme)) return { error: 'Invalid theme.' };
    out.theme = body.theme;
  }
  if (has('icon')) {
    if (!['bolt', 'star', 'chart', 'shield', 'rocket'].includes(body.icon)) return { error: 'Invalid icon.' };
    out.icon = body.icon;
  }
  if (has('badge')) { out.badge = String(body.badge || '').trim().slice(0, 30); }
  if (has('buttonText')) { out.buttonText = String(body.buttonText || '').trim().slice(0, 30) || 'Purchase Now'; }
  if (has('compareLabel')) { out.compareLabel = String(body.compareLabel || '').trim().slice(0, 20); }
  if (has('highlight')) out.highlight = body.highlight === true || body.highlight === 'true';
  if (has('requirements')) {
    const r = Array.isArray(body.requirements) ? body.requirements : String(body.requirements || '').split('\n');
    const list = r.map((x) => String(x).trim()).filter(Boolean);
    if (list.length > 10 || list.some((x) => x.length > 160)) return { error: 'Requirements: max 10 lines, 160 characters each.' };
    out.requirements = list;
  }
  if (has('compareFeatures')) {
    const f = Array.isArray(body.compareFeatures) ? body.compareFeatures : String(body.compareFeatures || '').split('\n');
    const list = f.map((x) => String(x).trim()).filter(Boolean);
    if (list.length > 20 || list.some((x) => x.length > 80)) return { error: 'Comparison: max 20 lines, 80 characters each.' };
    out.compareFeatures = list;
  }
  if (has('active')) out.active = body.active === true || body.active === 'true';
  if (has('sortOrder')) {
    const v = Number(body.sortOrder);
    if (!Number.isFinite(v) || v < 0 || v > 9999) return { error: 'Invalid sort order.' };
    out.sortOrder = Math.round(v);
  }
  return { value: out };
}

const adminShape = async (p, hasFile) => ({
  key: p.key, name: p.name, description: p.description, features: p.features,
  priceKes: p.priceKes, priceUsd: p.priceUsd, active: p.active, sortOrder: p.sortOrder,
  theme: p.theme, icon: p.icon, badge: p.badge, highlight: p.highlight, buttonText: p.buttonText,
  compareLabel: p.compareLabel, compareFeatures: p.compareFeatures, requirements: p.requirements || [],
  orderCount: await Order.countDocuments({ productKey: p.key }),
  hasFile, history: (p.history || []).slice(-15).reverse(),
});

// GET /api/admin/catalog - every bot, including inactive ones
router.get('/catalog', async (req, res) => {
  const [products, files] = await Promise.all([listProducts(), ProductFile.find()]);
  const withFile = new Set(files.map((f) => f.productKey));
  res.json({ success: true, products: await Promise.all(products.map((p) => adminShape(p, withFile.has(p.key)))) });
});

// POST /api/admin/catalog - add a new bot. The key is permanent. Upload its .ex5 afterwards.
router.post('/catalog', async (req, res) => {
  try {
    const key = String(req.body.key || '').trim().toLowerCase();
    if (!KEY_RE.test(key)) return res.status(400).json({ success: false, message: 'Key: 2-31 chars, lowercase letters, numbers and dashes only (e.g. "gold-pro"). It cannot be changed later.' });
    const { value, error } = cleanFields(req.body, { partial: false });
    if (error) return res.status(400).json({ success: false, message: error });
    if (await getProduct(key)) return res.status(409).json({ success: false, message: 'A bot with this key already exists.' });

    const p = await Product.create({
      key, ...value, active: value.active !== undefined ? value.active : true,
      sortOrder: value.sortOrder !== undefined ? value.sortOrder : 100,
      history: [{ by: req.user._id, byEmail: req.user.email, field: 'created', to: value.priceKes }],
    });
    res.status(201).json({ success: true, product: await adminShape(p, false) });
  } catch (err) {
    if (err.code === 11000) return res.status(409).json({ success: false, message: 'A bot with this key already exists.' });
    console.error('CATALOG CREATE ERROR:', err);
    res.status(500).json({ success: false, message: 'Could not create bot.' });
  }
});

// PUT /api/admin/catalog/:key - edit name, description, features, prices, active, order.
// New orders use the new price immediately; existing orders keep theirs.
router.put('/catalog/:key', async (req, res) => {
  try {
    const p = await getProduct(req.params.key);
    if (!p) return res.status(404).json({ success: false, message: 'Bot not found.' });
    const { value, error } = cleanFields(req.body, { partial: true });
    if (error) return res.status(400).json({ success: false, message: error });

    const hist = [];
    for (const field of ['name', 'priceKes', 'priceUsd', 'active']) {
      if (value[field] !== undefined && value[field] !== p[field]) {
        hist.push({ by: req.user._id, byEmail: req.user.email, field, from: p[field], to: value[field] });
      }
    }
    Object.assign(p, value, { updatedAt: new Date() });
    p.history.push(...hist);
    await p.save();
    const hasFile = !!(await ProductFile.findOne({ productKey: p.key }));
    res.json({ success: true, product: await adminShape(p, hasFile) });
  } catch (err) {
    console.error('CATALOG UPDATE ERROR:', err);
    res.status(500).json({ success: false, message: 'Could not update bot.' });
  }
});

// DELETE /api/admin/catalog/:key - remove a bot.
//   * never sold      -> deleted completely (and its uploaded file)
//   * has orders      -> ARCHIVED (hidden, cannot be bought). Past buyers keep their download and licence.
router.delete('/catalog/:key', async (req, res) => {
  try {
    const p = await getProduct(req.params.key);
    if (!p) return res.status(404).json({ success: false, message: 'Bot not found.' });

    const orders = await Order.countDocuments({ productKey: p.key });
    if (orders > 0) {
      if (p.active) {
        p.history.push({ by: req.user._id, byEmail: req.user.email, field: 'active', from: true, to: false });
        p.active = false; p.updatedAt = new Date();
        await p.save();
      }
      return res.json({ success: true, archived: true, message: `"${p.name}" has ${orders} past order(s), so it was archived (hidden from the website). Past buyers keep their download and licence.` });
    }

    const file = await ProductFile.findOneAndDelete({ productKey: p.key });
    if (file) fs.unlink(path.join(FILES_DIR, file.storedName), () => {});
    await Product.deleteOne({ _id: p._id });
    res.json({ success: true, archived: false, message: `"${p.name}" was deleted.` });
  } catch (err) {
    console.error('CATALOG DELETE ERROR:', err);
    res.status(500).json({ success: false, message: 'Could not remove bot.' });
  }
});

// Site settings: comparison text and PayPal contact details.
const SETTING_KEYS = ['compareBlurb', 'contactWhatsApp', 'contactEmail', 'paypalNote'];

router.get('/settings', async (req, res) => {
  await getProduct('x'); // makes sure defaults exist
  const rows = await Setting.find({ key: { $in: SETTING_KEYS } });
  const out = Object.fromEntries(SETTING_KEYS.map((k) => [k, '']));
  rows.forEach((r) => { out[r.key] = r.value; });
  res.json({ success: true, ...out });
});

// PUT /api/admin/settings  { compareBlurb?, contactWhatsApp?, contactEmail?, paypalNote? }
router.put('/settings', async (req, res) => {
  const b = req.body || {};
  const set = {};
  if (b.compareBlurb !== undefined) set.compareBlurb = String(b.compareBlurb).trim().slice(0, 400);
  if (b.paypalNote !== undefined) set.paypalNote = String(b.paypalNote).trim().slice(0, 500);
  if (b.contactWhatsApp !== undefined) {
    const digits = String(b.contactWhatsApp).replace(/[^\d]/g, '');
    if (digits && (digits.length < 8 || digits.length > 15)) {
      return res.status(400).json({ success: false, message: 'WhatsApp number: use the international format with country code, e.g. 254712345678.' });
    }
    set.contactWhatsApp = digits;
  }
  if (b.contactEmail !== undefined) {
    const e = String(b.contactEmail).trim().toLowerCase();
    if (e && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) return res.status(400).json({ success: false, message: 'Invalid contact email.' });
    set.contactEmail = e;
  }
  for (const [key, value] of Object.entries(set)) {
    await Setting.updateOne({ key }, { $set: { value, updatedAt: new Date() } }, { upsert: true });
  }
  res.json({ success: true, ...set });
});

module.exports = router;
