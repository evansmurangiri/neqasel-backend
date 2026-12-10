/**
 * Integration tests for the single MongoDB backend. Needs a MongoDB server (MONGO_URI).
 * WARNING: the target database is DROPPED at start; use a throwaway one.
 *   MONGO_URI=mongodb://127.0.0.1:27017/neqasel_test npm test
 */
process.env.JWT_SECRET = 'test-jwt-secret';
process.env.JWT_EXPIRE = '1d';
process.env.LICENSE_ENCRYPTION_KEY = require('crypto').randomBytes(32).toString('hex');
process.env.PRIVATE_FILES_DIR = require('os').tmpdir() + '/neqasel-test-files-' + process.pid;
process.env.PAYPAL_CONTACT_EMAIL = 'paypal-test@example.com'; // test value only
process.env.PAYPAL_PRICE_USD_COMRADES = '40';
process.env.PAYPAL_PRICE_USD_MAJIQ = '110';

jest.mock('../utils/mpesa', () => ({
  stkPush: jest.fn(async () => ({ ResponseCode: '0', CheckoutRequestID: 'ws_CO_TEST_1', MerchantRequestID: 'mr1' })),
  stkQuery: jest.fn(async () => ({ errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' })),
}));

const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const app = require('../server');
const User = require('../models/User');
const Order = require('../models/Order');
const Product = require('../models/Product');
const Setting = require('../models/Setting');
const License = require('../models/License');
const DownloadLog = require('../models/DownloadLog');
const mpesa = require('../utils/mpesa');

const tok = (u) => 'Bearer ' + jwt.sign({ id: u._id }, process.env.JWT_SECRET);
const mkUser = (name, role = 'user') =>
  User.create({ name, email: `${name}${crypto.randomBytes(3).toString('hex')}@example.com`, password: 'password123', role });
const bin = (res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };

// A fake compiled file: binary bytes, no source markers.
const EX5 = Buffer.concat([Buffer.from([0x45, 0x58, 0x35, 0x00, 0x01, 0xff, 0xfe, 0x00]), crypto.randomBytes(4000)]);

const mpesaCallback = (checkoutId, amount, receipt = 'QGH7TEST01', code = 0) => ({
  Body: { stkCallback: {
    MerchantRequestID: 'mr1', CheckoutRequestID: checkoutId, ResultCode: code, ResultDesc: 'x',
    ...(code === 0 ? { CallbackMetadata: { Item: [
      { Name: 'Amount', Value: amount }, { Name: 'MpesaReceiptNumber', Value: receipt } ] } } : {}),
  } },
});

const verify = (key, login, server = 'Broker-Demo', product = 'neqasel') =>
  request(app).post('/api/licensing/verify').send({ license_key: key, mt5_login: login, broker_server: server, ...(product ? { product } : {}) });

let admin, alice, bob;

beforeAll(async () => {
  await mongoose.connect(process.env.MONGO_URI);
  await mongoose.connection.dropDatabase(); // tests assume a throwaway database
  await Order.syncIndexes(); await License.syncIndexes();
  admin = await mkUser('admin', 'admin');
  alice = await mkUser('alice');
  bob = await mkUser('bob');
  for (const key of ['comrades', 'majiq']) {
    const r = await request(app).post('/api/admin/product-files').set('Authorization', tok(admin))
      .field('productKey', key).field('version', '1.0').attach('file', EX5, 'Product.ex5');
    expect(r.status).toBe(201);
  }
});
afterAll(async () => { await mongoose.disconnect(); });

async function mpesaOrder(user, productKey = 'comrades') {
  const checkoutId = 'ws_CO_' + crypto.randomBytes(6).toString('hex');
  mpesa.stkPush.mockResolvedValueOnce({ ResponseCode: '0', CheckoutRequestID: checkoutId, MerchantRequestID: 'mr' });
  const r = await request(app).post('/api/mpesa/pay').set('Authorization', tok(user)).send({ phone: '0712345678', acceptedRequirements: true, productKey });
  expect(r.status).toBe(200);
  return { checkoutId, orderId: r.body.orderId };
}
const licenseOf = async (user, orderId) =>
  (await request(app).get('/api/orders/licenses').set('Authorization', tok(user))).body.licenses.find((l) => l.orderRef === `NQ-${orderId}`);

// ===================================================================================== M-PESA
describe('M-Pesa (your Buy Goods flow preserved)', () => {
  test('STK initiation creates a pending order at the catalogue price', async () => {
    const { orderId } = await mpesaOrder(alice);
    const o = await Order.findById(orderId);
    expect(o.status).toBe('pending'); expect(o.paymentMethod).toBe('mpesa'); expect(o.amount).toBe(5000);
  });

  test('1. successful payment completes the order and creates exactly one NeQasel licence (duplicate callback safe)', async () => {
    const { checkoutId, orderId } = await mpesaOrder(alice);
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 5000)).expect(200);
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 5000)).expect(200);
    const o = await Order.findById(orderId);
    expect(o.status).toBe('completed'); expect(o.mpesaReceiptNumber).toBe('QGH7TEST01'); expect(o.licenseId).toBeTruthy();
    expect(await License.countDocuments({ order: orderId })).toBe(1);
    expect((await User.findById(alice._id)).purchases.filter((p) => p.mpesaReceiptNumber === 'QGH7TEST01').length).toBe(1);
    const lic = await licenseOf(alice, orderId);
    expect(lic.maxAccounts).toBe(2); expect(lic.licenseKey.length).toBeGreaterThan(30);
  });

  test('callback with too-small amount does not complete the order', async () => {
    const { checkoutId, orderId } = await mpesaOrder(bob);
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 10)).expect(200);
    expect((await Order.findById(orderId)).status).toBe('pending');
  });

  test('failed callback marks failed; a later forged success cannot revive it', async () => {
    const { checkoutId, orderId } = await mpesaOrder(bob);
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 0, undefined, 1032)).expect(200);
    expect((await Order.findById(orderId)).status).toBe('failed');
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 5000)).expect(200);
    expect((await Order.findById(orderId)).status).toBe('failed');
  });

  test('status endpoint returns the download token only once completed', async () => {
    const { checkoutId } = await mpesaOrder(bob);
    let r = await request(app).get(`/api/mpesa/status/${checkoutId}`).set('Authorization', tok(bob));
    expect(r.body.status).toBe('pending'); expect(r.body.downloadToken).toBeNull();
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 5000, 'QGH7TEST02'));
    r = await request(app).get(`/api/mpesa/status/${checkoutId}`).set('Authorization', tok(bob));
    expect(r.body.status).toBe('completed'); expect(r.body.orderId).toBeTruthy();
  });
});

describe('"Stuck on processing" fix: Safaricom STK Query fallback when the callback never arrives', () => {
  const age = (id, ms) => Order.updateOne({ _id: id }, { $set: { createdAt: new Date(Date.now() - ms) } });
  const status = (checkoutId, who) => request(app).get(`/api/mpesa/status/${checkoutId}`).set('Authorization', tok(who));

  test('fresh order: Safaricom is not queried yet (callback gets a head start)', async () => {
    mpesa.stkQuery.mockClear();
    const { checkoutId } = await mpesaOrder(alice);
    await status(checkoutId, alice);
    expect(mpesa.stkQuery).not.toHaveBeenCalled();
  });

  test('callback lost + customer paid: status completes the order, issues the licence, then a late callback only adds the receipt', async () => {
    const { checkoutId, orderId } = await mpesaOrder(alice);
    await age(orderId, 60000);
    mpesa.stkQuery.mockResolvedValueOnce({ ResponseCode: '0', ResultCode: '0', ResultDesc: 'The service request is processed successfully.' });
    const r = await status(checkoutId, alice);
    expect(r.body.status).toBe('completed');
    const o = await Order.findById(orderId);
    expect(o.verifiedVia).toBe('stk_query'); expect(o.licenseId).toBeTruthy();
    expect(await License.countDocuments({ order: orderId })).toBe(1);
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 5000, 'QGH7LATE001')).expect(200);
    const after = await Order.findById(orderId);
    expect(after.mpesaReceiptNumber).toBe('QGH7LATE001'); expect(await License.countDocuments({ order: orderId })).toBe(1);
  });

  test('still being processed by the customer: stays pending', async () => {
    const { checkoutId, orderId } = await mpesaOrder(alice);
    await age(orderId, 60000);
    mpesa.stkQuery.mockResolvedValueOnce({ errorCode: '500.001.1001', errorMessage: 'The transaction is being processed' });
    expect((await status(checkoutId, alice)).body.status).toBe('pending');
  });

  test('customer cancelled / wrong PIN: order becomes failed', async () => {
    const { checkoutId, orderId } = await mpesaOrder(alice);
    await age(orderId, 60000);
    mpesa.stkQuery.mockResolvedValueOnce({ ResultCode: '1032', ResultDesc: 'Request cancelled by user' });
    expect((await status(checkoutId, alice)).body.status).toBe('failed');
  });

  test('Safaricom is not hammered: at most one query per 8 seconds per order; errors never break the endpoint', async () => {
    const { checkoutId, orderId } = await mpesaOrder(alice);
    await age(orderId, 60000);
    mpesa.stkQuery.mockClear();
    mpesa.stkQuery.mockRejectedValueOnce(new Error('network down'));
    const r1 = await status(checkoutId, alice);
    expect(r1.status).toBe(200); expect(r1.body.status).toBe('pending');
    await status(checkoutId, alice); await status(checkoutId, alice);
    expect(mpesa.stkQuery).toHaveBeenCalledTimes(1);
  });

  test("another customer's order is never queried or revealed", async () => {
    const { checkoutId, orderId } = await mpesaOrder(alice);
    await age(orderId, 60000);
    mpesa.stkQuery.mockClear();
    await status(checkoutId, bob).then((r) => expect(r.status).toBe(404));
    expect(mpesa.stkQuery).not.toHaveBeenCalled();
  });
});

// ===================================================================================== PAYPAL
describe('PayPal manual confirmation', () => {
  let order;
  test('checkout offers PayPal with configured email and order reference, nothing hard-coded', async () => {
    expect((await request(app).get('/api/paypal/config')).body.enabled).toBe(true);
    const r = await request(app).post('/api/paypal/orders').set('Authorization', tok(alice)).send({ acceptedRequirements: true, productKey: 'comrades' });
    expect(r.status).toBe(201);
    expect(r.body.paypalEmail).toBe('paypal-test@example.com');
    expect(r.body.orderRef).toMatch(/^NQ-[0-9A-F]{10}$/);
    expect(r.body.currency).toBe('USD'); expect(r.body.amount).toBe(40);
    order = r.body;
  });
  test('3. unpaid order cannot download', async () => {
    await request(app).get(`/api/download/order/${order.orderId}`).set('Authorization', tok(alice)).expect(403);
  });
  test('customer submission alone does NOT mark paid or unlock download', async () => {
    await request(app).post(`/api/paypal/orders/${order.orderId}/submit`).set('Authorization', tok(alice))
      .send({ transactionId: '5TY12345AB678901C', payerEmail: 'a@example.com' }).expect(200);
    expect((await Order.findById(order.orderId)).status).toBe('awaiting_verification');
    await request(app).get(`/api/download/order/${order.orderId}`).set('Authorization', tok(alice)).expect(403);
  });
  test('customers cannot approve; anonymous cannot reach admin API', async () => {
    await request(app).post(`/api/admin/orders/${order.orderId}/approve`).set('Authorization', tok(alice)).send({ receivedAmount: 40 }).expect(403);
    await request(app).get('/api/admin/orders').expect(401);
    await request(app).get('/api/admin/licenses').set('Authorization', tok(bob)).expect(403);
  });
  test('same transaction id cannot be used on another order', async () => {
    const o2 = await request(app).post('/api/paypal/orders').set('Authorization', tok(bob)).send({ acceptedRequirements: true, productKey: 'comrades' });
    await request(app).post(`/api/paypal/orders/${o2.body.orderId}/submit`).set('Authorization', tok(bob)).send({ transactionId: '5TY12345AB678901C' }).expect(409);
  });
  test('admin cannot approve with an amount below the price', async () => {
    await request(app).post(`/api/admin/orders/${order.orderId}/approve`).set('Authorization', tok(admin)).send({ receivedAmount: 10 }).expect(409);
    expect((await Order.findById(order.orderId)).status).toBe('awaiting_verification');
  });
  test('2. admin approval completes the order and creates exactly one licence, even with a simultaneous double click', async () => {
    const approve = () => request(app).post(`/api/admin/orders/${order.orderId}/approve`).set('Authorization', tok(admin)).send({ receivedAmount: 40, note: 'seen in PayPal' });
    const [a, b] = await Promise.all([approve(), approve()]);
    expect([a.status, b.status].sort()).toEqual([200, 409]); // atomic on real MongoDB
    expect((await Order.findById(order.orderId)).status).toBe('completed');
    expect(await License.countDocuments({ order: order.orderId })).toBe(1);
    expect((await User.findById(alice._id)).purchases.filter((p) => p.orderId === String(order.orderId)).length).toBe(1);
    expect((await licenseOf(alice, order.orderId)).maxAccounts).toBe(2);
  });
  test('4. rejected PayPal payment cannot download and cannot be approved later', async () => {
    const o = await request(app).post('/api/paypal/orders').set('Authorization', tok(bob)).send({ acceptedRequirements: true, productKey: 'majiq' });
    await request(app).post(`/api/paypal/orders/${o.body.orderId}/submit`).set('Authorization', tok(bob)).send({ transactionId: 'FAKE0000TXN0001' }).expect(200);
    await request(app).post(`/api/admin/orders/${o.body.orderId}/reject`).set('Authorization', tok(admin)).send({ note: 'No such payment in PayPal' }).expect(200);
    await request(app).get(`/api/download/order/${o.body.orderId}`).set('Authorization', tok(bob)).expect(403);
    await request(app).post(`/api/admin/orders/${o.body.orderId}/approve`).set('Authorization', tok(admin)).send({ receivedAmount: 110 }).expect(409);
  });
});

// ===================================================================================== DOWNLOAD
describe('Secure download', () => {
  let paid;
  beforeAll(async () => { paid = await Order.findOne({ user: alice._id, status: 'completed', paymentMethod: 'paypal' }); });

  test('12. owner gets a zip with the exact .ex5 AND the setup guide, and can repeat it later', async () => {
    const get = () => request(app).get(`/api/download/order/${paid._id}`).set('Authorization', tok(alice)).buffer(true).parse(bin);
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.headers['content-disposition']).toMatch(/NeQasel-Comrades-Masterset\.zip/);
    const zip = new AdmZip(r.body);
    expect(zip.getEntries().map((e) => e.entryName).sort()).toEqual(['NeQasel-Comrades-Masterset.ex5', 'NeQasel-Setup-Guide.pdf']);
    expect(Buffer.compare(zip.readFile('NeQasel-Comrades-Masterset.ex5'), EX5)).toBe(0);
    expect((await get()).status).toBe(200);
    expect(await DownloadLog.countDocuments({ order: paid._id, success: true })).toBe(2);
  });
  test('setup guide PDF is public', async () => {
    const r = await request(app).get('/api/download/guide/setup').buffer(true).parse(bin);
    expect(r.status).toBe(200); expect(r.body.subarray(0, 5).toString()).toBe('%PDF-');
  });
  test('13. another customer cannot download with someone else\'s order id or token', async () => {
    await request(app).get(`/api/download/order/${paid._id}`).set('Authorization', tok(bob)).expect(404);
    await request(app).get(`/api/download/${paid.downloadToken}`).set('Authorization', tok(bob)).expect(404);
    await request(app).get(`/api/download/order/${paid._id}`).expect(401);
  });
  test('orders list drives the Download button and leaks no internals', async () => {
    const r = await request(app).get('/api/orders/mine').set('Authorization', tok(alice));
    for (const o of r.body.orders) expect(o.canDownload).toBe(o.status === 'completed');
    expect(JSON.stringify(r.body)).not.toMatch(/downloadToken|storedName/);
  });
  test('uploading source code or non-compiled files is refused; non-admins cannot upload', async () => {
    const send = (buf, name) => request(app).post('/api/admin/product-files').set('Authorization', tok(admin)).field('productKey', 'comrades').attach('file', buf, name);
    expect((await send(Buffer.from('#property copyright "x"\n' + 'a'.repeat(3000)), 'EA.mq5')).status).toBe(400);
    expect((await send(Buffer.from('#property copyright "x"\n' + 'a'.repeat(3000)), 'EA.ex5')).status).toBe(400);
    expect((await send(Buffer.from('hello world '.repeat(300)), 'notes.ex5')).status).toBe(400);
    const z = new AdmZip(); z.addFile('EA.ex5', EX5); z.addFile('src/EA.mq5', Buffer.from('src'));
    expect((await send(z.toBuffer(), 'bundle.zip')).status).toBe(400);
    await request(app).post('/api/admin/product-files').set('Authorization', tok(alice)).field('productKey', 'comrades').attach('file', EX5, 'x.ex5').expect(403);
  });
});

// ===================================================================================== LICENSING (same backend)
describe('Licensing inside the NeQasel backend (max 2 MT5 accounts)', () => {
  const regBody = (login, server = 'Broker-Demo') => ({ mt5Login: String(login), brokerServer: server });
  const reg = (who, lic, login, server) => request(app).post(`/api/orders/licenses/${lic.id}/accounts`).set('Authorization', tok(who)).send(regBody(login, server));
  const freshLicense = async (who) => {
    const { checkoutId, orderId } = await mpesaOrder(who);
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 5000, 'Q' + crypto.randomBytes(5).toString('hex').toUpperCase()));
    return licenseOf(who, orderId);
  };

  test('5-7. first and second MT5 account activate, a third is rejected by the backend', async () => {
    const L = await freshLicense(alice);
    expect((await reg(alice, L, 7001)).status).toBe(200);
    expect((await reg(alice, L, 7002)).status).toBe(200);
    const third = await reg(alice, L, 7003);
    expect(third.status).toBe(409); expect(third.body.message).toMatch(/2 active accounts/);
    expect((await verify(L.licenseKey, 7001)).body.valid).toBe(true);
    expect((await verify(L.licenseKey, 7002)).body.valid).toBe(true);
    expect((await verify(L.licenseKey, 7003)).body.valid).toBe(false);
  });

  test('limit holds under 10 simultaneous registrations (atomic): exactly 2 succeed', async () => {
    const L = await freshLicense(alice);
    const codes = (await Promise.all([...Array(10)].map((_, i) => reg(alice, L, 9000 + i)))).map((r) => r.status);
    expect(codes.filter((c) => c === 200).length).toBe(2);
    expect(codes.filter((c) => c === 409).length).toBe(8);
    expect((await License.findById(L.id)).accounts.length).toBe(2);
  });

  test('the same account cannot be registered twice, even simultaneously', async () => {
    const L = await freshLicense(alice);
    const codes = (await Promise.all([...Array(5)].map(() => reg(alice, L, 555))) ).map((r) => r.status);
    expect(codes.filter((c) => c === 200).length).toBe(1);
    expect((await License.findById(L.id)).accounts.length).toBe(1);
  });

  test('numeric MT5 login in the EA request is accepted; malformed requests are 400', async () => {
    const L = await freshLicense(alice);
    await reg(alice, L, 123456);
    const r = await request(app).post('/api/licensing/verify').send({ license_key: L.licenseKey, mt5_login: 123456, broker_server: 'Broker-Demo', product: 'neqasel' });
    expect(r.status).toBe(200); expect(r.body.valid).toBe(true);
    expect((await request(app).post('/api/licensing/verify').send({ license_key: L.licenseKey })).status).toBe(400);
  });

  test('8-10. wrong product, unknown key and unregistered account all fail verification', async () => {
    const L = await freshLicense(alice);
    await reg(alice, L, 4242);
    expect((await verify(L.licenseKey, 4242, 'Broker-Demo', 'skylerfx')).body.valid).toBe(false); // other product
    expect((await verify('x'.repeat(43), 4242)).body.message).toBe('Invalid license key.');
    expect((await verify(L.licenseKey, 4242, 'Other-Broker')).body.valid).toBe(false);              // server must match
    expect((await verify(L.licenseKey, 4242, 'Broker-Demo', null)).body.valid).toBe(true);          // EA without product = neqasel
  });

  test('accounts are PERMANENT: a customer has no way to replace or remove one (routes do not exist)', async () => {
    const L = await freshLicense(alice);
    await reg(alice, L, 111); await reg(alice, L, 112);
    const acc = (await License.findById(L.id)).accounts[0];
    const url = `/api/orders/licenses/${L.id}/accounts/${acc._id}`;
    for (const r of [
      request(app).post(`${url}/replace`).set('Authorization', tok(alice)).send({ mt5Login: '113', brokerServer: 'X' }),
      request(app).put(url).set('Authorization', tok(alice)).send({ mt5Login: '113', brokerServer: 'X' }),
      request(app).delete(url).set('Authorization', tok(alice)),
      request(app).post(`/api/admin/licenses/${L.id}/accounts/${acc._id}/reassign`).set('Authorization', tok(alice)).send({ mt5Login: '113', brokerServer: 'X', reason: 'me' }), // customer on the admin route
    ]) { const x = await r; expect([403, 404]).toContain(x.status); }
    const after = (await License.findById(L.id)).accounts.map((a) => `${a.login}@${a.server}`).sort();
    expect(after).toEqual(['111@Broker-Demo', '112@Broker-Demo']);   // unchanged
    expect((await reg(alice, L, 113)).status).toBe(409);               // and no free slot appears
    expect((await verify(L.licenseKey, 111)).body.valid).toBe(true);
    expect((await verify(L.licenseKey, 113)).body.valid).toBe(false);
  });

  test('support-only: an admin can reassign one account (reason required); history + audit kept; others cannot', async () => {
    const L = await freshLicense(alice);
    await reg(alice, L, 211); await reg(alice, L, 212);
    const acc = (await License.findById(L.id)).accounts[0];
    const call = (body, who = admin) => request(app).post(`/api/admin/licenses/${L.id}/accounts/${acc._id}/reassign`).set('Authorization', tok(who)).send(body);
    expect((await call({ mt5Login: '213', brokerServer: 'New-Server' }, alice)).status).toBe(403);
    expect((await call({ mt5Login: '213', brokerServer: 'New-Server' })).status).toBe(400);                  // reason required
    expect((await call({ mt5Login: '12', brokerServer: 'New-Server', reason: 'x' })).status).toBe(400);      // invalid login
    expect((await call({ mt5Login: '212', brokerServer: 'Broker-Demo', reason: 'x' })).status).toBe(409);    // already on the licence
    const ok = await call({ mt5Login: '213', brokerServer: 'New-Server', reason: 'Broker closed account 211' });
    expect(ok.status).toBe(200);
    expect((await verify(L.licenseKey, 211)).body.valid).toBe(false);
    expect((await verify(L.licenseKey, 213, 'New-Server')).body.valid).toBe(true);
    expect((await License.findById(L.id)).accounts.length).toBe(2);   // still exactly 2
    const d = (await request(app).get(`/api/admin/licenses/${L.id}`).set('Authorization', tok(admin))).body.license;
    expect(d.history[0]).toMatchObject({ oldLogin: '211', newLogin: '213', reason: 'Broker closed account 211' });
    expect(d.events.map((e) => e.type)).toEqual(expect.arrayContaining(['issued', 'account_registered', 'account_reassigned']));
    expect(d.events.find((e) => e.type === 'account_reassigned').actor).toMatch(/^admin:/);
  });

  test("another customer cannot touch someone else's licence", async () => {
    const L = await freshLicense(alice);
    expect((await reg(bob, L, 999)).status).toBe(404);
    expect((await reg(bob, L, 12)).status).toBe(400); // too-short logins are rejected by validation
  });

  test('admin: list shows limit and accounts; revoke blocks the EA and the download, reactivate restores both', async () => {
    const L = await freshLicense(alice);
    await reg(alice, L, 310);
    const list = (await request(app).get('/api/admin/licenses').set('Authorization', tok(admin))).body.licenses;
    const mine = list.find((l) => l.id === L.id);
    expect(mine).toMatchObject({ maxAccounts: 2, activeAccounts: 1, status: 'active' }); expect(mine.customerEmail).toBeTruthy();
    expect(mine).not.toHaveProperty('licenseKey'); // admin list never exposes keys
    await request(app).post(`/api/admin/licenses/${L.id}/revoke`).set('Authorization', tok(admin)).send({ reason: 'chargeback' }).expect(200);
    const v = (await verify(L.licenseKey, 310)).body;
    expect(v.valid).toBe(false); expect(v.message).toMatch(/revoked/);
    expect((await reg(alice, L, 320)).status).toBe(409);
    const order = await Order.findOne({ licenseId: L.id });
    await request(app).get(`/api/download/order/${order._id}`).set('Authorization', tok(alice)).expect(403);
    await request(app).post(`/api/admin/licenses/${L.id}/reactivate`).set('Authorization', tok(admin)).send({}).expect(200);
    expect((await verify(L.licenseKey, 310)).body.valid).toBe(true);
    await request(app).get(`/api/download/order/${order._id}`).set('Authorization', tok(alice)).expect(200);
  });

  test('licence key is stored hashed and encrypted, never in plain text', async () => {
    const L = await freshLicense(alice);
    const raw = JSON.stringify((await License.findById(L.id)).toObject());
    expect(raw).not.toContain(L.licenseKey);
  });

  test('legacy completed order (before licensing existed) is back-filled on first visit', async () => {
    const legacy = await Order.create({ user: bob._id, productKey: 'majiq', productName: 'MasterSet Majiq', amount: 14499,
      phone: '254700000000', status: 'completed', mpesaReceiptNumber: 'OLDRECEIPT1', paidAt: new Date(), downloadToken: 'x'.repeat(64) });
    const r = await request(app).get('/api/orders/mine').set('Authorization', tok(bob));
    expect(r.body.orders.find((o) => o.id === String(legacy._id)).licenseStatus).toBe('active');
    expect(await License.countDocuments({ order: legacy._id })).toBe(1);
  });
});

// ===================================================================================== AUTH / ADMIN LOGIN
describe('Sign up, sign in and admin login', () => {
  test('register -> login; roles can never be self-assigned; email is case-insensitive; duplicates refused', async () => {
    const email = `Journey${crypto.randomBytes(3).toString('hex')}@Example.com`;
    const reg = await request(app).post('/api/auth/register').send({ name: 'Journey', email, password: 'password123', role: 'admin' });
    expect(reg.status).toBe(201); expect(reg.body.user.role).toBe('user');
    expect((await request(app).post('/api/auth/register').send({ name: 'J', email: email.toUpperCase(), password: 'password123' })).status).toBe(400);
    expect((await request(app).post('/api/auth/register').send({ name: 'J', email: 'short@example.com', password: '123' })).status).toBe(400);
    const login = await request(app).post('/api/auth/login').send({ email: `  ${email.toLowerCase()} `, password: 'password123' });
    expect(login.status).toBe(200); expect(login.body.user.role).toBe('user');
    expect((await request(app).post('/api/auth/login').send({ email, password: 'wrong-password' })).status).toBe(401);
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`).expect(200);
  });

  test('admin bootstrap from env: creates the admin, they log in, reach the admin API; customers cannot', async () => {
    process.env.ADMIN_EMAIL = 'Owner@Example.com'; process.env.ADMIN_PASSWORD = 'OwnerPass#2026';
    const { ensureAdminFromEnv } = require('../utils/bootstrapAdmin');
    await ensureAdminFromEnv();
    const login = await request(app).post('/api/auth/login').send({ email: 'owner@example.com', password: 'OwnerPass#2026' });
    expect(login.status).toBe(200); expect(login.body.user.role).toBe('admin');
    const h = { Authorization: `Bearer ${login.body.token}` };
    await request(app).get('/api/admin/orders').set(h).expect(200);
    await request(app).get('/api/admin/catalog').set(h).expect(200);
    // existing customer account with that email is promoted, password kept
    const u = await User.create({ name: 'Existing', email: 'later-admin@example.com', password: 'mypassword1' });
    process.env.ADMIN_EMAIL = 'later-admin@example.com'; process.env.ADMIN_PASSWORD = 'ignored-password';
    await ensureAdminFromEnv();
    expect((await User.findById(u._id)).role).toBe('admin');
    expect((await request(app).post('/api/auth/login').send({ email: 'later-admin@example.com', password: 'mypassword1' })).body.user.role).toBe('admin');
    delete process.env.ADMIN_EMAIL; delete process.env.ADMIN_PASSWORD;
  });

  test('full journey: register -> pay (M-Pesa) -> licence -> 2 accounts (3rd refused) -> EA verify -> download', async () => {
    const email = `buyer${crypto.randomBytes(3).toString('hex')}@example.com`;
    const reg = await request(app).post('/api/auth/register').send({ name: 'Buyer', email, password: 'password123' });
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    const checkoutId = 'ws_CO_' + crypto.randomBytes(6).toString('hex');
    mpesa.stkPush.mockResolvedValueOnce({ ResponseCode: '0', CheckoutRequestID: checkoutId, MerchantRequestID: 'm' });
    const pay = await request(app).post('/api/mpesa/pay').set(auth).send({ phone: '0712345678', acceptedRequirements: true, productKey: 'majiq' });
    await request(app).get(`/api/download/order/${pay.body.orderId}`).set(auth).expect(403);
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 14499, 'QGH7JOURNY')).expect(200);
    const lic = (await request(app).get('/api/orders/licenses').set(auth)).body.licenses[0];
    expect(lic.maxAccounts).toBe(2);
    const r = (n, s) => request(app).post(`/api/orders/licenses/${lic.id}/accounts`).set(auth).send({ mt5Login: n, brokerServer: s });
    expect((await r('55501', 'Demo-A')).status).toBe(200); expect((await r('55502', 'Demo-B')).status).toBe(200); expect((await r('55503', 'Demo-C')).status).toBe(409);
    expect((await verify(lic.licenseKey, 55502, 'Demo-B')).body.valid).toBe(true);
    await request(app).get(`/api/download/order/${pay.body.orderId}`).set(auth).expect(200);
  });
});

// ===================================================================================== CATALOGUE
describe('Admin catalogue: prices, themes, adding and removing bots', () => {
  const put = (key, body, who = admin) => request(app).put(`/api/admin/catalog/${key}`).set('Authorization', tok(who)).send(body);
  const post = (body, who = admin) => request(app).post('/api/admin/catalog').set('Authorization', tok(who)).send(body);
  const del = (key, who = admin) => request(app).delete(`/api/admin/catalog/${key}`).set('Authorization', tok(who));

  test('public list: active bots, prices and storefront look; the original two keep their current design data', async () => {
    const r = await request(app).get('/api/products');
    const by = Object.fromEntries(r.body.products.map((p) => [p.key, p]));
    expect(by.comrades).toMatchObject({ priceKes: 5000, theme: 'blue', icon: 'bolt', buttonText: 'Access Now', highlight: false });
    expect(by.majiq).toMatchObject({ priceKes: 14499, theme: 'purple', icon: 'star', badge: 'Most Popular', highlight: true });
    expect(by.majiq.features[0]).toMatch(/Dual confirmation/); expect(by.majiq.compareFeatures.length).toBe(7);
    expect(r.body.settings.compareBlurb).toMatch(/Neqaset is an EA robot/);
    expect(JSON.stringify(r.body)).not.toMatch(/history|_id|byEmail/);
  });
  test('only admins can change the catalogue', async () => {
    await put('comrades', { priceKes: 1 }, alice).expect(403);
    await request(app).put('/api/admin/catalog/comrades').send({ priceKes: 1 }).expect(401);
    await post({ key: 'x-bot', name: 'X', priceKes: 10 }, bob).expect(403);
    await del('comrades', alice).expect(403);
  });
  test('invalid prices and fields are rejected', async () => {
    for (const body of [{ priceKes: 0 }, { priceKes: -5 }, { priceKes: 'abc' }, { priceKes: 99999999 }, { priceUsd: 0.1 }, { name: 'x' }, { theme: 'neon' }, { icon: 'nope' }]) {
      expect((await put('comrades', body)).status).toBe(400);
    }
    expect((await put('nope-bot', { priceKes: 10 })).status).toBe(404);
  });
  test('a new KES price is charged on the next M-Pesa order; the old amount no longer completes it', async () => {
    const r = await put('comrades', { priceKes: 6000 });
    expect(r.body.product.history[0]).toMatchObject({ field: 'priceKes', from: 5000, to: 6000 });
    const { checkoutId, orderId } = await mpesaOrder(alice, 'comrades');
    expect((await Order.findById(orderId)).amount).toBe(6000);
    expect(mpesa.stkPush.mock.calls.at(-1)[0].amount).toBe(6000);
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 5000)).expect(200);
    expect((await Order.findById(orderId)).status).toBe('pending');
    await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 6000, 'QGH7NEWPR1')).expect(200);
    expect((await Order.findById(orderId)).status).toBe('completed');
    await put('comrades', { priceKes: 5000 }).expect(200);
  });
  test('PayPal USD price follows the catalogue; empty USD price switches PayPal off for that bot', async () => {
    const carol = await mkUser('carol');
    const o1 = await request(app).post('/api/paypal/orders').set('Authorization', tok(carol)).send({ acceptedRequirements: true, productKey: 'majiq' });
    expect(o1.body.amount).toBe(110);
    await put('majiq', { priceUsd: 120 }).expect(200);
    const o2 = await request(app).post('/api/paypal/orders').set('Authorization', tok(carol)).send({ acceptedRequirements: true, productKey: 'majiq' });
    expect(o2.body.orderId).toBe(o1.body.orderId); expect(o2.body.amount).toBe(120);
    await put('majiq', { priceUsd: null }).expect(200);
    await request(app).post('/api/paypal/orders').set('Authorization', tok(bob)).send({ acceptedRequirements: true, productKey: 'majiq' }).expect(503);
    await put('majiq', { priceUsd: 110 }).expect(200);
  });
  test('comparison text is editable and public', async () => {
    await request(app).put('/api/admin/settings').set('Authorization', tok(admin)).send({ compareBlurb: 'New blurb' }).expect(200);
    expect((await request(app).get('/api/products')).body.settings.compareBlurb).toBe('New blurb');
    await request(app).put('/api/admin/settings').set('Authorization', tok(alice)).send({ compareBlurb: 'x' }).expect(403);
  });

  describe('adding and removing a bot', () => {
    const KEY = 'gold-pro';
    let buyerOrderId;
    test('admin adds a bot with its own look; it appears publicly; bad and duplicate keys are refused', async () => {
      expect((await post({ key: 'Bad Key', name: 'Bad', priceKes: 100 })).status).toBe(400);
      const r = await post({ key: KEY, name: 'Gold Pro', description: 'New EA', priceKes: 7500, priceUsd: 55, theme: 'amber', icon: 'rocket',
        badge: 'New', highlight: true, buttonText: 'Get It', features: '⚡ Fast\nSafe', compareLabel: 'Pro', compareFeatures: 'Neqaset Robot (EA)\nGold Pro Exclusive' });
      expect(r.status).toBe(201);
      expect((await post({ key: KEY, name: 'Dup', priceKes: 1 })).status).toBe(409);
      const p = (await request(app).get('/api/products')).body.products.find((x) => x.key === KEY);
      expect(p).toMatchObject({ name: 'Gold Pro', priceKes: 7500, priceUsd: 55, theme: 'amber', icon: 'rocket', badge: 'New', highlight: true,
        buttonText: 'Get It', features: ['⚡ Fast', 'Safe'], compareLabel: 'Pro', compareFeatures: ['Neqaset Robot (EA)', 'Gold Pro Exclusive'] });
    });
    test('its .ex5 is uploaded; a buyer pays and gets a 2-account licence + a zip named after the bot', async () => {
      await request(app).post('/api/admin/product-files').set('Authorization', tok(admin)).field('productKey', KEY).attach('file', EX5, 'GoldPro.ex5').expect(201);
      const { checkoutId, orderId } = await mpesaOrder(bob, KEY);
      buyerOrderId = orderId;
      expect((await Order.findById(orderId)).amount).toBe(7500);
      await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 7500, 'QGH7GOLD01')).expect(200);
      const lic = await licenseOf(bob, orderId);
      expect(lic.productKey).toBe(KEY); expect(lic.maxAccounts).toBe(2);
      const dl = await request(app).get(`/api/download/order/${orderId}`).set('Authorization', tok(bob)).buffer(true).parse(bin);
      expect(dl.headers['content-disposition']).toMatch(/NeQasel-Gold-Pro\.zip/);
      expect(new AdmZip(dl.body).getEntries().map((e) => e.entryName).sort()).toEqual(['NeQasel-Gold-Pro.ex5', 'NeQasel-Setup-Guide.pdf']);
    });
    test('hide: disappears and cannot be bought, previous buyer keeps access', async () => {
      await put(KEY, { active: false }).expect(200);
      expect((await request(app).get('/api/products')).body.products.some((p) => p.key === KEY)).toBe(false);
      await request(app).post('/api/mpesa/pay').set('Authorization', tok(alice)).send({ phone: '0712345678', acceptedRequirements: true, productKey: KEY }).expect(400);
      await request(app).post('/api/paypal/orders').set('Authorization', tok(alice)).send({ acceptedRequirements: true, productKey: KEY }).expect(400);
      await request(app).get(`/api/download/order/${buyerOrderId}`).set('Authorization', tok(bob)).expect(200);
      await put(KEY, { active: true }).expect(200);
    });
    test('remove a bot that has sales: archived (not deleted); past buyer keeps download + licence', async () => {
      const r = await del(KEY);
      expect(r.body).toMatchObject({ success: true, archived: true });
      expect((await request(app).get('/api/products')).body.products.some((p) => p.key === KEY)).toBe(false);
      expect(await Product.findOne({ key: KEY })).toBeTruthy();
      await request(app).get(`/api/download/order/${buyerOrderId}`).set('Authorization', tok(bob)).expect(200);
    });
    test('remove a bot that was never sold: deleted completely, with its file', async () => {
      await post({ key: 'never-sold', name: 'Never Sold', priceKes: 100 }).expect(201);
      await request(app).post('/api/admin/product-files').set('Authorization', tok(admin)).field('productKey', 'never-sold').attach('file', EX5, 'N.ex5').expect(201);
      const r = await del('never-sold');
      expect(r.body).toMatchObject({ success: true, archived: false });
      expect(await Product.findOne({ key: 'never-sold' })).toBeNull();
      expect((await request(app).get('/api/admin/product-files').set('Authorization', tok(admin))).body.files.some((f) => f.productKey === 'never-sold')).toBe(false);
      await del('never-sold').expect(404);
    });
    test('a deleted default bot does NOT come back after a restart (seeding runs once)', async () => {
      expect(await Setting.findOne({ key: 'catalogSeeded' })).toBeTruthy();
      await post({ key: 'temp-bot', name: 'Temp', priceKes: 100 }).expect(201);
      const fresh = require('../utils/catalog');
      fresh.resetSeedingForTests(); // simulates a server restart (the in-memory "already seeded" flag is lost)
      const saved = (await Product.findOne({ key: 'comrades' })).toObject();
      await Product.deleteOne({ key: 'comrades' });
      await fresh.ensureSeeded();
      expect(await Product.findOne({ key: 'comrades' })).toBeNull();
      await Product.collection.insertOne(saved); // restore for any later test
      await del('temp-bot').expect(200);
    });
  });
});

describe('Upgrade safety', () => {
  test('an order carrying a licence id from an old external service is repaired with a real licence', async () => {
    const legacy = await Order.create({ user: bob._id, productKey: 'comrades', productName: 'Comrades Masterset', amount: 5000,
      phone: '254700000001', status: 'completed', mpesaReceiptNumber: 'OLDEXT0001', paidAt: new Date(), downloadToken: 'y'.repeat(64),
      licenseId: '3f2b8f0e-1111-4222-8333-444455556666', licenseStatus: 'active' });
    const r = await request(app).get('/api/orders/mine').set('Authorization', tok(bob));
    expect(r.body.orders.find((o) => o.id === String(legacy._id)).licenseStatus).toBe('active');
    const fixed = await Order.findById(legacy._id);
    expect(mongoose.Types.ObjectId.isValid(fixed.licenseId)).toBe(true);
    expect(await License.countDocuments({ order: legacy._id })).toBe(1);
    expect((await licenseOf(bob, legacy._id)).maxAccounts).toBe(2);
  });
});


// ===================================================================================== NEW: conditions, multi-buyer, PayPal contact
describe('Recommended conditions shown before buying', () => {
  test('every bot ships with the default conditions; admins can edit them per bot', async () => {
    const list = (await request(app).get('/api/products')).body.products;
    const c = list.find((p) => p.key === 'comrades');
    expect(c.requirements).toEqual([
      'Recommended minimum equity: $100 USD',
      'Spread below 40 (for 0.01 lot on a Standard account: below $0.40 USD)',
      'Leverage 1:500 or higher',
    ]);
    const r = await request(app).put('/api/admin/catalog/comrades').set('Authorization', tok(admin)).send({ requirements: 'Equity $200\nLeverage 1:1000' });
    expect(r.status).toBe(200);
    expect((await request(app).get('/api/products')).body.products.find((p) => p.key === 'comrades').requirements).toEqual(['Equity $200', 'Leverage 1:1000']);
    await request(app).put('/api/admin/catalog/comrades').set('Authorization', tok(admin)).send({ requirements: Array(11).fill('x') }).expect(400);
    await request(app).put('/api/admin/catalog/comrades').set('Authorization', tok(admin)).send({ requirements: ['Recommended minimum equity: $100 USD', 'Spread below 40 (for 0.01 lot on a Standard account: below $0.40 USD)', 'Leverage 1:500 or higher'] }).expect(200);
  });

  test('checkout is refused until the buyer confirms the conditions (M-Pesa and PayPal); acceptance is recorded', async () => {
    const no = await request(app).post('/api/mpesa/pay').set('Authorization', tok(alice)).send({ phone: '0712345678', productKey: 'comrades' });
    expect(no.status).toBe(400); expect(no.body.message).toMatch(/requirements/i);
    await request(app).post('/api/mpesa/pay').set('Authorization', tok(alice)).send({ phone: '0712345678', productKey: 'comrades', acceptedRequirements: 'yes' }).expect(400);
    await request(app).post('/api/paypal/orders').set('Authorization', tok(alice)).send({ productKey: 'comrades' }).expect(400);
    const { orderId } = await mpesaOrder(alice);
    expect((await Order.findById(orderId)).requirementsAcceptedAt).toBeTruthy();
  });
});

describe('Several buyers of the same bot: one licence each, 2 accounts each, no sharing', () => {
  test('5 buyers get 5 different keys; each key only works for its own registered accounts', async () => {
    const buyers = await Promise.all([...Array(5)].map((_, i) => mkUser('multi' + i)));
    const keys = [];
    for (const [i, u] of buyers.entries()) {
      const { checkoutId, orderId } = await mpesaOrder(u, 'majiq');
      await request(app).post('/api/mpesa/callback').send(mpesaCallback(checkoutId, 14499, 'QMULTI' + i + crypto.randomBytes(3).toString('hex').toUpperCase()));
      const lic = await licenseOf(u, orderId);
      expect(lic.maxAccounts).toBe(2);
      keys.push({ u, lic });
    }
    expect(new Set(keys.map((k) => k.lic.licenseKey)).size).toBe(5);
    expect(new Set(keys.map((k) => k.lic.id)).size).toBe(5);

    // everyone registers 2 accounts (all at once), the 3rd of every buyer is refused
    await Promise.all(keys.flatMap(({ u, lic }, i) => [
      request(app).post(`/api/orders/licenses/${lic.id}/accounts`).set('Authorization', tok(u)).send({ mt5Login: `80${i}0001`, brokerServer: 'Broker-X' }),
      request(app).post(`/api/orders/licenses/${lic.id}/accounts`).set('Authorization', tok(u)).send({ mt5Login: `80${i}0002`, brokerServer: 'Broker-Y' }),
    ]));
    for (const [i, { u, lic }] of keys.entries()) {
      expect((await request(app).post(`/api/orders/licenses/${lic.id}/accounts`).set('Authorization', tok(u)).send({ mt5Login: `80${i}0003`, brokerServer: 'Broker-Z' })).status).toBe(409);
      expect((await verify(lic.licenseKey, `80${i}0001`, 'Broker-X')).body.valid).toBe(true);
      expect((await verify(lic.licenseKey, `80${i}0002`, 'Broker-Y')).body.valid).toBe(true);
      // another buyer's account is NOT valid under this key (a shared key cannot unlock other people's accounts)
      const other = (i + 1) % 5;
      expect((await verify(lic.licenseKey, `80${other}0001`, 'Broker-X')).body.valid).toBe(false);
      // and a buyer cannot register accounts on someone else's licence
      expect((await request(app).post(`/api/orders/licenses/${keys[other].lic.id}/accounts`).set('Authorization', tok(u)).send({ mt5Login: '9990001', brokerServer: 'B' })).status).toBe(404);
    }
  });
});

describe('PayPal: customer contact (editable by admin) and automatic redirect after approval', () => {
  const set = (b, who = admin) => request(app).put('/api/admin/settings').set('Authorization', tok(who)).send(b);
  let dave, ord;

  test('defaults come from your site; admin can change WhatsApp, email and message; bad values and non-admins are refused', async () => {
    const g = (await request(app).get('/api/admin/settings').set('Authorization', tok(admin))).body;
    expect(g.contactWhatsApp).toBe('254746155245'); expect(g.contactEmail).toBe('support@neqasel.com'); expect(g.paypalNote).toMatch(/transaction ID/);
    expect((await set({ contactWhatsApp: '12' })).status).toBe(400);
    expect((await set({ contactEmail: 'nope' })).status).toBe(400);
    await set({ contactWhatsApp: '+254 711 222 333' }, alice).then((r) => expect(r.status).toBe(403));
    const ok = await set({ contactWhatsApp: '+254 711 222 333', contactEmail: 'Pay@Neqasel.com', paypalNote: 'Message us after paying.' });
    expect(ok.status).toBe(200); expect(ok.body.contactWhatsApp).toBe('254711222333'); expect(ok.body.contactEmail).toBe('pay@neqasel.com');
  });

  test('the PayPal checkout returns the current contact; customer submits, waits, status shows awaiting', async () => {
    dave = await mkUser('dave');
    const r = await request(app).post('/api/paypal/orders').set('Authorization', tok(dave)).send({ acceptedRequirements: true, productKey: 'comrades' });
    expect(r.status).toBe(201);
    expect(r.body.contact).toMatchObject({ whatsapp: '254711222333', whatsappLink: 'https://wa.me/254711222333', email: 'pay@neqasel.com', note: 'Message us after paying.' });
    ord = r.body;
    await request(app).post(`/api/paypal/orders/${ord.orderId}/submit`).set('Authorization', tok(dave)).send({ transactionId: 'DAVE00TXN0001XYZ' }).expect(200);
    const st = await request(app).get(`/api/paypal/orders/${ord.orderId}`).set('Authorization', tok(dave));
    expect(st.body.status).toBe('awaiting_verification');
    expect((await request(app).get('/api/paypal/config')).body.contact.whatsapp).toBe('254711222333');
  });

  test('status is private to the owner', async () => {
    await request(app).get(`/api/paypal/orders/${ord.orderId}`).set('Authorization', tok(bob)).expect(404);
    await request(app).get(`/api/paypal/orders/${ord.orderId}`).expect(401);
    await request(app).get('/api/paypal/orders/not-an-id').set('Authorization', tok(dave)).expect(404);
  });

  test('after the admin approves, the same status call reports completed (the checkout window then redirects)', async () => {
    await request(app).post(`/api/admin/orders/${ord.orderId}/approve`).set('Authorization', tok(admin)).send({ receivedAmount: 40 }).expect(200);
    expect((await request(app).get(`/api/paypal/orders/${ord.orderId}`).set('Authorization', tok(dave))).body.status).toBe('completed');
    await request(app).get(`/api/download/order/${ord.orderId}`).set('Authorization', tok(dave)).expect(200);
  });

  test('a rejection is reported with the admin\'s reason', async () => {
    const eve = await mkUser('eve');
    const o = await request(app).post('/api/paypal/orders').set('Authorization', tok(eve)).send({ acceptedRequirements: true, productKey: 'comrades' });
    await request(app).post(`/api/paypal/orders/${o.body.orderId}/submit`).set('Authorization', tok(eve)).send({ transactionId: 'EVE000TXN00002XYZ' }).expect(200);
    await request(app).post(`/api/admin/orders/${o.body.orderId}/reject`).set('Authorization', tok(admin)).send({ note: 'Payment not found' }).expect(200);
    const st = (await request(app).get(`/api/paypal/orders/${o.body.orderId}`).set('Authorization', tok(eve))).body;
    expect(st).toMatchObject({ status: 'rejected', adminNote: 'Payment not found' });
  });
});
