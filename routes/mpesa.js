const express = require('express');
const crypto = require('crypto');
const { stkPush } = require('../utils/mpesa');
const Order = require('../models/Order');
<<<<<<< HEAD
const { protect } = require('../middleware/auth');
const { getProduct } = require('../utils/catalog');
const { markOrderPaid, newOrderRef } = require('../utils/orders');
const { stkQuery } = require('../utils/mpesa');

const router = express.Router();

=======
const User = require('../models/User');
const { protect } = require('../middleware/auth');

const router = express.Router();

const PRODUCTS = {
  comrades: {
    name: 'Comrades Masterset',
    amount: 5000,
    file: 'comrades-masterset.zip',
  },
  majiq: {
    name: 'MasterSet Majiq',
    amount: 14499,
    file: 'masterset-majiq.zip',
  },
};

>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
/**
 * ================================
 * STK PUSH INITIATION (FIXED SAFE)
 * ================================
 */
router.post('/pay', protect, async (req, res) => {
  try {
    console.log('📩 STK INIT REQUEST:', req.body);

    const { phone, productKey } = req.body;

<<<<<<< HEAD
    // Price is ALWAYS taken from the server-side catalogue, never from the browser.
    const product = await getProduct(productKey);
    if (!product || !product.active) {
=======
    const product = PRODUCTS[productKey];
    if (!product) {
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
      return res.status(400).json({
        success: false,
        message: 'Invalid product.',
      });
    }

<<<<<<< HEAD
    // The buyer must confirm the bot's recommended conditions (spread, leverage, equity ...).
    if (product.requirements?.length && req.body.acceptedRequirements !== true) {
      return res.status(400).json({
        success: false,
        message: 'Please confirm that you have read and meet the requirements for this bot.',
      });
    }

=======
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
    /**
     * 🔥 SAFE AUTH CHECK (PREVENTS 500 ERROR)
     */
    if (!req.user || !req.user._id) {
      console.log('❌ AUTH FAILED: req.user missing');

      return res.status(401).json({
        success: false,
        message: 'Unauthorized. Please login again.',
      });
    }

    // FORMAT PHONE
    let formattedPhone = phone.replace(/\D/g, '');

    if (formattedPhone.startsWith('0')) {
      formattedPhone = '254' + formattedPhone.slice(1);
    }

    if (formattedPhone.startsWith('7') && formattedPhone.length === 9) {
      formattedPhone = '254' + formattedPhone;
    }

    if (formattedPhone.length !== 12) {
      return res.status(400).json({
        success: false,
        message: 'Invalid phone number format.',
      });
    }

    console.log('📱 Formatted phone:', formattedPhone);

    /**
     * CREATE ORDER
     */
    const order = await Order.create({
      user: req.user._id,
      productKey,
      productName: product.name,
<<<<<<< HEAD
      amount: product.priceKes,
      currency: 'KES',
      paymentMethod: 'mpesa',
      orderRef: newOrderRef(),
      phone: formattedPhone,
      status: 'pending',
      requirementsAcceptedAt: product.requirements?.length ? new Date() : undefined,
=======
      amount: product.amount,
      phone: formattedPhone,
      status: 'pending',
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
    });

    console.log('🧾 Order created:', order._id.toString());

    /**
     * STK PUSH
     */
    const stkResponse = await stkPush({
      phone: formattedPhone,
<<<<<<< HEAD
      amount: product.priceKes,
=======
      amount: product.amount,
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
      orderId: order._id.toString(),
      description: `${product.name} Purchase`,
    });

    console.log('📲 STK RESPONSE:', stkResponse);

    if (!stkResponse || stkResponse.ResponseCode !== '0') {
      order.status = 'failed';
      await order.save();

      return res.status(400).json({
        success: false,
        message: stkResponse?.ResponseDescription || 'STK Push failed.',
      });
    }

    order.checkoutRequestId =
      stkResponse.CheckoutRequestID || stkResponse.CheckoutRequestId;

    order.merchantRequestId = stkResponse.MerchantRequestID;

    await order.save();

    console.log('✅ STK SENT SUCCESSFULLY');

    return res.json({
      success: true,
      checkoutRequestId: order.checkoutRequestId,
      orderId: order._id,
    });

  } catch (err) {
    console.error('❌ STK PUSH ERROR:', err);

    return res.status(500).json({
      success: false,
      message: 'Payment initiation failed.',
      error: err.message,
    });
  }
});

/**
 * ================================
 * CALLBACK (SAFE - NO CRASH)
 * ================================
 */
router.post('/callback', async (req, res) => {
  try {
    console.log('📥 CALLBACK RECEIVED:', JSON.stringify(req.body, null, 2));

    const stkCallback = req.body?.Body?.stkCallback;

    if (!stkCallback) {
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }

    const checkoutId = stkCallback.CheckoutRequestID;
    const resultCode = stkCallback.ResultCode;

    const order = await Order.findOne({
      checkoutRequestId: checkoutId,
    });

    if (!order) {
      return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
    }

    if (resultCode === 0) {
      const meta = stkCallback.CallbackMetadata?.Item || [];

<<<<<<< HEAD
      const receipt = meta.find((i) => i.Name === 'MpesaReceiptNumber')?.Value;
      const paidAmount = Number(meta.find((i) => i.Name === 'Amount')?.Value);

      // Safaricom callbacks are unsigned: never unlock a product for less than the price.
      if (!Number.isFinite(paidAmount) || paidAmount < order.amount) {
        console.error('❌ AMOUNT MISMATCH - order not completed:', order._id.toString(), paidAmount, order.amount);
        await Order.updateOne(
          { _id: order._id, status: 'pending' },
          { $set: { adminNote: `M-Pesa callback amount mismatch (got ${paidAmount}, expected ${order.amount})` } }
        );
        return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
      }

      // Atomic + idempotent: duplicate callbacks cannot double-complete or double-issue.
      const done = await markOrderPaid(order._id, {
        fromStatuses: ['pending'],
        set: { mpesaReceiptNumber: receipt, verifiedVia: 'callback' },
      });

      if (!done && receipt) {
        // Order was already completed (e.g. by the STK Query fallback): just record the receipt.
        await Order.updateOne(
          { _id: order._id, status: 'completed', $or: [{ mpesaReceiptNumber: { $exists: false } }, { mpesaReceiptNumber: null }] },
          { $set: { mpesaReceiptNumber: receipt } }
        );
      }

      console.log(done ? '💰 PAYMENT COMPLETED' : 'ℹ️ Duplicate/late callback ignored');
    } else {
      // Only a still-pending order can fail; never overwrite a completed one.
      await Order.updateOne({ _id: order._id, status: 'pending' }, { $set: { status: 'failed' } });
=======
      const receipt = meta.find(
        (i) => i.Name === 'MpesaReceiptNumber'
      )?.Value;

      order.status = 'completed';
      order.mpesaReceiptNumber = receipt;
      order.paidAt = new Date();
      order.downloadToken = crypto.randomBytes(32).toString('hex');

      await order.save();

      await User.findByIdAndUpdate(order.user, {
        $push: {
          purchases: {
            productKey: order.productKey,
            productName: order.productName,
            amount: order.amount,
            paidAt: new Date(),
            mpesaReceiptNumber: receipt,
          },
        },
      });

      console.log('💰 PAYMENT COMPLETED');

    } else {
      order.status = 'failed';
      await order.save();

>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
      console.log('❌ PAYMENT FAILED');
    }

    return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });

  } catch (err) {
    console.error('❌ CALLBACK ERROR:', err);

    return res.json({ ResultCode: 0, ResultDesc: 'Accepted' });
  }
});

/**
 * ================================
 * STATUS CHECK (SAFE)
 * ================================
 */
<<<<<<< HEAD
/**
 * Decide what Daraja's STK Query answer means.
 *  ResultCode "0"                  -> paid
 *  any other ResultCode            -> failed / cancelled / wrong PIN / insufficient funds ...
 *  no ResultCode (errorCode ...)   -> still being processed by the customer
 */
const interpretStkQuery = (data) => {
  if (!data || data.ResultCode === undefined || data.ResultCode === null || data.ResultCode === '') return 'pending';
  return String(data.ResultCode) === '0' ? 'paid' : 'failed';
};

const QUERY_AFTER_MS = 12 * 1000;   // give the normal callback a head start
const QUERY_EVERY_MS = 8 * 1000;    // never hammer Safaricom
const QUERY_UNTIL_MS = 60 * 60 * 1000;

router.get('/status/:checkoutRequestId', protect, async (req, res) => {
  try {
    let order = await Order.findOne({
=======
router.get('/status/:checkoutRequestId', protect, async (req, res) => {
  try {
    const order = await Order.findOne({
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
      checkoutRequestId: req.params.checkoutRequestId,
      user: req.user?._id,
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found.',
      });
    }

<<<<<<< HEAD
    // The callback can be lost (tunnel down, server asleep). Ask Safaricom directly instead of waiting forever.
    const age = Date.now() - new Date(order.createdAt).getTime();
    if (order.status === 'pending' && age > QUERY_AFTER_MS && age < QUERY_UNTIL_MS) {
      const claimed = await Order.findOneAndUpdate(
        {
          _id: order._id,
          status: 'pending',
          $or: [{ lastQueryAt: { $exists: false } }, { lastQueryAt: null }, { lastQueryAt: { $lt: new Date(Date.now() - QUERY_EVERY_MS) } }],
        },
        { $set: { lastQueryAt: new Date() } },
        { new: true }
      );

      if (claimed) {
        try {
          const verdict = interpretStkQuery(await stkQuery(order.checkoutRequestId));
          if (verdict === 'paid') {
            console.log('💰 PAYMENT CONFIRMED VIA STK QUERY:', order._id.toString());
            await markOrderPaid(order._id, { fromStatuses: ['pending'], set: { verifiedVia: 'stk_query' } });
          } else if (verdict === 'failed') {
            console.log('❌ PAYMENT FAILED/CANCELLED (STK QUERY):', order._id.toString());
            await Order.updateOne({ _id: order._id, status: 'pending' }, { $set: { status: 'failed' } });
          }
        } catch (qErr) {
          console.error('STK QUERY ERROR (will retry):', qErr.message);
        }
        order = await Order.findById(order._id);
      }
    }

    return res.json({
      success: true,
      orderId: order._id,
      orderRef: order.orderRef,
=======
    return res.json({
      success: true,
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
      status: order.status,
      downloadToken:
        order.status === 'completed' ? order.downloadToken : null,
    });

  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

<<<<<<< HEAD
module.exports = router;
module.exports.interpretStkQuery = interpretStkQuery;
=======
module.exports = router;
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
