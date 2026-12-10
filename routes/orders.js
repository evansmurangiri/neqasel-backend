const express = require('express');
const mongoose = require('mongoose');
const Order = require('../models/Order');
const { protect } = require('../middleware/auth');
const { ensureLicense, canDownload } = require('../utils/orders');
const licensing = require('../utils/licensing');

const router = express.Router();

const present = (o) => ({
  id: o._id,
  orderRef: o.orderRef || null,
  productKey: o.productKey,
  productName: o.productName,
  amount: o.amount,
  currency: o.currency || 'KES',
  paymentMethod: o.paymentMethod || 'mpesa',
  status: o.status,
  createdAt: o.createdAt,
  paidAt: o.paidAt || null,
  paypalTransactionId: o.paypalTransactionId || null,
  adminNote: o.status === 'rejected' ? o.adminNote || null : null,
  canDownload: canDownload(o),
  licenseStatus: o.status === 'completed' ? o.licenseStatus || (o.licenseId ? 'active' : 'pending') : null,
});

// GET /api/orders/mine - the customer's own orders. The Download button is driven by canDownload.
router.get('/mine', protect, async (req, res) => {
  try {
    let orders = await Order.find({ user: req.user._id }).sort({ createdAt: -1 }).limit(100);

    // Lazy backfill: paid orders that predate licensing (or whose licence call failed) get one now.
    orders = await Promise.all(
      orders.map((o) => (o.status === 'completed' ? ensureLicense(o) : o))
    );

    res.json({ success: true, orders: orders.map(present) });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Could not load orders.' });
  }
});

// GET /api/orders/licenses - licence keys + registered MT5 accounts of the logged-in customer
router.get('/licenses', protect, async (req, res) => {
  try {
    res.json({ success: true, licenses: await licensing.myLicenses(req.user) });
  } catch (err) {
    console.error('LICENSES ERROR:', err.message);
    res.status(500).json({ success: false, message: 'Could not load licences.' });
  }
});

const mt5Ok = (login, server) => /^\d{3,20}$/.test(String(login || '').trim()) && String(server || '').trim().length > 0;
const fail = (res, err) => res.status(err.status || 500).json({ success: false, message: err.status ? err.message : 'Something went wrong.' });

// Ownership and the 2-account limit are enforced inside the licensing engine (atomic update).
// Accounts are PERMANENT: there is intentionally no replace/remove endpoint for customers.
router.post('/licenses/:licenseId/accounts', protect, async (req, res) => {
  try {
    const { mt5Login, brokerServer, accountLabel } = req.body;
    if (!mt5Ok(mt5Login, brokerServer)) {
      return res.status(400).json({ success: false, message: 'Enter your numeric MT5 login and the exact broker server name.' });
    }
    await licensing.addAccount(req.user, req.params.licenseId, {
      login: mt5Login, server: brokerServer, label: accountLabel ? String(accountLabel).slice(0, 100) : undefined,
    });
    res.json({ success: true, message: 'MT5 account registered successfully.' });
  } catch (err) { fail(res, err); }
});

module.exports = router;
module.exports.validObjectId = mongoose.Types.ObjectId.isValid;
