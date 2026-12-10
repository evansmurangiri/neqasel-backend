const express = require('express');
const Order = require('../models/Order');
const { protect } = require('../middleware/auth');
const { getProduct, listProducts, getContact } = require('../utils/catalog');
const mongoose = require('mongoose');
const { newOrderRef } = require('../utils/orders');

const router = express.Router();

// Payment destination comes ONLY from environment configuration.
const paypalConfig = () => {
  const email = (process.env.PAYPAL_CONTACT_EMAIL || '').trim();
  const link = (process.env.PAYPAL_PAYMENT_LINK || '').trim();
  const valid = (v) => v && !/^YOUR_/i.test(v);
  return {
    email: valid(email) ? email : null,
    link: valid(link) && /^https:\/\//i.test(link) ? link : null,
  };
};

const instructions = async (order) => {
  const cfg = paypalConfig();
  return {
    contact: await getContact(),
    orderId: order._id,
    orderRef: order.orderRef,
    productName: order.productName,
    amount: order.amount,
    currency: order.currency,
    paypalEmail: cfg.email,
    paypalLink: cfg.link,
    status: order.status,
    steps: [
      `Send exactly ${order.amount} ${order.currency} via PayPal${cfg.email ? ` to ${cfg.email}` : ''}.`,
      `Put this order reference in the PayPal payment note: ${order.orderRef}`,
      'Then submit your PayPal transaction ID below. An administrator will verify the payment in PayPal.',
      'Your download unlocks only after the payment is confirmed. A screenshot or a claim of payment is not enough.',
    ],
  };
};

// GET /api/paypal/config  (public: which PayPal options are usable)
router.get('/config', async (req, res) => {
  const cfg = paypalConfig();
  const prices = {};
  for (const p of await listProducts({ activeOnly: true })) prices[p.key] = p.priceUsd;
  res.json({
    success: true,
    enabled: !!(cfg.email || cfg.link),
    currency: 'USD',
    prices,
    contactEmail: process.env.PAYPAL_SUPPORT_EMAIL || null,
    contact: await getContact(),
  });
});

// POST /api/paypal/orders  { productKey }  -> creates (or reuses) a pending PayPal order
router.post('/orders', protect, async (req, res) => {
  try {
    const { productKey } = req.body;
    const product = await getProduct(productKey);
    if (!product || !product.active) return res.status(400).json({ success: false, message: 'Invalid product.' });

    if (product.requirements?.length && req.body.acceptedRequirements !== true) {
      return res.status(400).json({ success: false, message: 'Please confirm that you have read and meet the requirements for this bot.' });
    }

    const cfg = paypalConfig();
    const usd = product.priceUsd;
    if ((!cfg.email && !cfg.link) || !usd) {
      return res.status(503).json({ success: false, message: 'PayPal payments are not available right now.' });
    }

    // Reuse an open PayPal order for the same product instead of piling up pending orders.
    let order = await Order.findOne({
      user: req.user._id, productKey, paymentMethod: 'paypal',
      status: { $in: ['pending', 'awaiting_verification'] },
    });

    if (order && order.status === 'pending' && order.amount !== usd) {
      // Price changed before the customer submitted anything: use the current price.
      order.amount = usd;
      await order.save();
    }

    if (!order) {
      order = await Order.create({
        user: req.user._id,
        productKey,
        productName: product.name,
        amount: usd,
        currency: 'USD',
        paymentMethod: 'paypal',
        orderRef: newOrderRef(),
        status: 'pending',
        requirementsAcceptedAt: product.requirements?.length ? new Date() : undefined,
      });
    }

    res.status(201).json({ success: true, ...(await instructions(order)) });
  } catch (err) {
    console.error('PAYPAL ORDER ERROR:', err);
    res.status(500).json({ success: false, message: 'Could not create PayPal order.' });
  }
});

// POST /api/paypal/orders/:id/submit  { transactionId, payerEmail?, note? }
// Records what the customer SAYS they paid. It never marks the order paid.
router.post('/orders/:id/submit', protect, async (req, res) => {
  try {
    const transactionId = String(req.body.transactionId || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{8,30}$/.test(transactionId)) {
      return res.status(400).json({ success: false, message: 'Enter a valid PayPal transaction ID (letters and numbers only).' });
    }
    const payerEmail = String(req.body.payerEmail || '').trim().toLowerCase().slice(0, 200);
    if (payerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payerEmail)) {
      return res.status(400).json({ success: false, message: 'Invalid payer email.' });
    }
    const note = String(req.body.note || '').trim().slice(0, 500);

    const dupe = await Order.findOne({ paypalTransactionId: transactionId, _id: { $ne: req.params.id } });
    if (dupe) {
      return res.status(409).json({ success: false, message: 'This transaction ID has already been submitted.' });
    }

    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.id, user: req.user._id, paymentMethod: 'paypal',
        status: { $in: ['pending', 'awaiting_verification'] },
      },
      {
        $set: {
          status: 'awaiting_verification',
          paypalTransactionId: transactionId,
          paypalPayerEmail: payerEmail || undefined,
          paypalCustomerNote: note || undefined,
          paypalSubmittedAt: new Date(),
        },
      },
      { new: true }
    );

    if (!order) {
      return res.status(404).json({ success: false, message: 'PayPal order not found or no longer awaiting payment.' });
    }

    res.json({
      success: true,
      status: order.status,
      message: 'Submitted. An administrator will verify your payment; your download unlocks once it is confirmed.',
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ success: false, message: 'This transaction ID has already been submitted.' });
    }
    console.error('PAYPAL SUBMIT ERROR:', err);
    res.status(500).json({ success: false, message: 'Could not submit payment details.' });
  }
});

// GET /api/paypal/orders/:id  - status of YOUR OWN PayPal order (the checkout window polls this and
// redirects to My Orders as soon as the admin approves the payment).
router.get('/orders/:id', protect, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ success: false, message: 'Order not found.' });
    const order = await Order.findOne({ _id: req.params.id, user: req.user._id, paymentMethod: 'paypal' });
    if (!order) return res.status(404).json({ success: false, message: 'Order not found.' });
    res.json({
      success: true,
      orderId: order._id,
      orderRef: order.orderRef,
      status: order.status,
      adminNote: order.status === 'rejected' ? order.adminNote || null : null,
      contact: await getContact(),
    });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Could not load order.' });
  }
});

module.exports = router;
