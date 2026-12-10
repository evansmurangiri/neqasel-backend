
const express = require('express');
const { stkPush, stkQuery } = require('../utils/mpesa');
const Order = require('../models/Order');
const { protect } = require('../middleware/auth');
const { getProduct } = require('../utils/catalog');
const { markOrderPaid, newOrderRef } = require('../utils/orders');

const router = express.Router();

const QUERY_AFTER_MS = 12 * 1000;
const QUERY_EVERY_MS = 8 * 1000;
const QUERY_UNTIL_MS = 60 * 60 * 1000;

/**
 * Normalize Kenyan phone numbers.
 */
const normalizePhone = (phone) => {
  if (!phone) {
    throw new Error('Phone number is required.');
  }

  let formatted = String(phone).replace(/\D/g, '');

  if (formatted.startsWith('0')) {
    formatted = `254${formatted.slice(1)}`;
  } else if (
    (formatted.startsWith('7') || formatted.startsWith('1')) &&
    formatted.length === 9
  ) {
    formatted = `254${formatted}`;
  }

  if (!/^254[17]\d{8}$/.test(formatted)) {
    throw new Error('Invalid Kenyan phone number format.');
  }

  return formatted;
};

/**
 * Safaricom callback acknowledgement.
 */
const acknowledgeCallback = (res) => {
  return res.json({
    ResultCode: 0,
    ResultDesc: 'Accepted',
  });
};

/**
 * Initiate M-Pesa STK Push.
 * Prices always come from the server catalogue.
 */
router.post('/pay', protect, async (req, res) => {
  let order = null;

  try {
    const { phone, productKey } = req.body || {};

    if (!req.user || !req.user._id) {
      return res.status(401).json({
        success: false,
        message: 'Unauthorized. Please login again.',
      });
    }

    if (!phone || !productKey) {
      return res.status(400).json({
        success: false,
        message: 'Phone number and product are required.',
      });
    }

    const product = await getProduct(productKey);

    if (!product || !product.active) {
      return res.status(400).json({
        success: false,
        message: 'Invalid product.',
      });
    }

    if (
      product.requirements?.length &&
      req.body.acceptedRequirements !== true
    ) {
      return res.status(400).json({
        success: false,
        message:
          'Please confirm that you have read and meet the requirements for this bot.',
      });
    }

    let formattedPhone;

    try {
      formattedPhone = normalizePhone(phone);
    } catch (phoneError) {
      return res.status(400).json({
        success: false,
        message: phoneError.message,
      });
    }

    const amount = Number(product.priceKes);

    if (!Number.isSafeInteger(amount) || amount < 1) {
      console.error('Invalid catalogue price:', productKey, product.priceKes);

      return res.status(500).json({
        success: false,
        message: 'Product price is incorrectly configured.',
      });
    }

    // Create pending order using trusted server-side data.
    order = await Order.create({
      user: req.user._id,
      productKey,
      productName: product.name,
      amount,
      currency: 'KES',
      paymentMethod: 'mpesa',
      orderRef: newOrderRef(),
      phone: formattedPhone,
      status: 'pending',
      requirementsAcceptedAt: product.requirements?.length
        ? new Date()
        : undefined,
    });

    console.log('M-Pesa order created:', order._id.toString());

    let stkResponse;

    try {
      stkResponse = await stkPush({
        phone: formattedPhone,
        amount,
        orderId: order._id.toString(),
        description: `${product.name} Purchase`,
      });
    } catch (stkError) {
      // A network timeout does not prove Safaricom rejected the request.
      // Keep the order pending for reconciliation.
      await Order.updateOne(
        { _id: order._id, status: 'pending' },
        {
          $set: {
            adminNote:
              'STK initiation could not be confirmed. Check Daraja before taking further action.',
          },
        }
      );

      console.error('STK initiation uncertain:', stkError.message);

      return res.status(502).json({
        success: false,
        orderId: order._id,
        orderRef: order.orderRef,
        message:
          'We could not confirm the STK request. Please check your M-Pesa messages and contact support before trying again.',
      });
    }

    if (
      !stkResponse ||
      stkResponse.ResponseCode !== '0' ||
      !stkResponse.CheckoutRequestID ||
      !stkResponse.MerchantRequestID
    ) {
      await Order.updateOne(
        { _id: order._id, status: 'pending' },
        {
          $set: {
            status: 'failed',
            adminNote: 'Daraja did not accept the STK Push request.',
          },
        }
      );

      return res.status(400).json({
        success: false,
        message:
          stkResponse?.ResponseDescription ||
          'Safaricom did not accept the STK Push request.',
      });
    }

    order.checkoutRequestId = stkResponse.CheckoutRequestID;
    order.merchantRequestId = stkResponse.MerchantRequestID;

    await order.save();

    console.log('STK Push accepted:', {
      orderId: order._id.toString(),
      checkoutRequestId: order.checkoutRequestId,
    });

    return res.json({
      success: true,
      checkoutRequestId: order.checkoutRequestId,
      orderId: order._id,
      orderRef: order.orderRef,
    });
  } catch (err) {
    console.error('STK PUSH ERROR:', err);

    // Do not automatically mark an order failed here:
    // the request may have reached Safaricom before a local error occurred.
    if (order) {
      try {
        await Order.updateOne(
          { _id: order._id, status: 'pending' },
          {
            $set: {
              adminNote:
                'Unexpected error during STK initiation. Payment requires reconciliation.',
            },
          }
        );
      } catch (updateError) {
        console.error(
          'Could not update order after STK error:',
          updateError.message
        );
      }
    }

    return res.status(500).json({
      success: false,
      message: 'Payment initiation failed. Please contact support if you received an M-Pesa prompt.',
      orderId: order?._id || null,
    });
  }
});

/**
 * M-Pesa callback.
 *
 * An order is completed only when:
 * 1. CheckoutRequestID matches an existing order.
 * 2. Safaricom reports a successful transaction.
 * 3. A non-empty M-Pesa receipt is supplied.
 * 4. The amount exactly matches the order amount.
 *
 * markOrderPaid performs atomic, idempotent completion.
 */
router.post('/callback', async (req, res) => {
  try {
    const stkCallback = req.body?.Body?.stkCallback;

    if (!stkCallback) {
      console.warn('Invalid M-Pesa callback payload.');
      return acknowledgeCallback(res);
    }

    const checkoutId = stkCallback.CheckoutRequestID;

    if (!checkoutId) {
      console.warn('M-Pesa callback missing CheckoutRequestID.');
      return acknowledgeCallback(res);
    }

    const resultCode = Number(stkCallback.ResultCode);

    if (!Number.isInteger(resultCode)) {
      console.warn('Invalid M-Pesa callback ResultCode:', stkCallback.ResultCode);
      return acknowledgeCallback(res);
    }

    const order = await Order.findOne({
      checkoutRequestId: checkoutId,
      paymentMethod: 'mpesa',
    });

    if (!order) {
      console.warn('Callback received for unknown checkout:', checkoutId);
      return acknowledgeCallback(res);
    }

    // Safaricom reports a failed or cancelled payment.
    if (resultCode !== 0) {
      const failed = await Order.updateOne(
        {
          _id: order._id,
          status: 'pending',
        },
        {
          $set: {
            status: 'failed',
            adminNote: `M-Pesa payment failed. ResultCode: ${resultCode}. ${String(
              stkCallback.ResultDesc || ''
            ).slice(0, 200)}`,
          },
        }
      );

      console.log('M-Pesa payment failure callback:', {
        orderId: order._id.toString(),
        resultCode,
        modified: failed.modifiedCount,
      });

      return acknowledgeCallback(res);
    }

    const items = stkCallback.CallbackMetadata?.Item || [];

    const receiptValue = items.find(
      (item) => item.Name === 'MpesaReceiptNumber'
    )?.Value;

    const amountValue = items.find(
      (item) => item.Name === 'Amount'
    )?.Value;

    const receipt =
      receiptValue === undefined || receiptValue === null
        ? ''
        : String(receiptValue).trim();

    const paidAmount = Number(amountValue);
    const expectedAmount = Number(order.amount);

    // Require receipt and exact payment amount.
    if (
      !receipt ||
      !Number.isFinite(paidAmount) ||
      !Number.isFinite(expectedAmount) ||
      paidAmount !== expectedAmount
    ) {
      console.error('M-Pesa payment verification failed:', {
        orderId: order._id.toString(),
        receiptPresent: Boolean(receipt),
        paidAmount,
        expectedAmount,
      });

      await Order.updateOne(
        {
          _id: order._id,
          status: 'pending',
        },
        {
          $set: {
            adminNote: `M-Pesa verification failed. Receipt present: ${Boolean(
              receipt
            )}; received amount: ${paidAmount}; expected amount: ${expectedAmount}.`,
          },
        }
      );

      // Acknowledge the callback but never complete the order.
      return acknowledgeCallback(res);
    }

    // Complete only pending orders, atomically.
    const completedOrder = await markOrderPaid(order._id, {
      fromStatuses: ['pending'],
      set: {
        mpesaReceiptNumber: receipt,
        verifiedVia: 'callback',
      },
    });

    if (completedOrder) {
      console.log('M-Pesa payment successfully verified:', {
        orderId: order._id.toString(),
        receipt,
        amount: paidAmount,
      });
    } else {
      // A duplicate callback may arrive after completion.
      const existing = await Order.findById(order._id);

      if (existing?.status === 'completed') {
        // Only attach a receipt if the completed order has none.
        await Order.updateOne(
          {
            _id: order._id,
            status: 'completed',
            $or: [
              { mpesaReceiptNumber: { $exists: false } },
              { mpesaReceiptNumber: null },
              { mpesaReceiptNumber: '' },
            ],
          },
          {
            $set: {
              mpesaReceiptNumber: receipt,
              verifiedVia: 'callback',
            },
          }
        );

        console.log('Duplicate M-Pesa callback safely handled:', {
          orderId: order._id.toString(),
        });
      } else {
        console.warn('M-Pesa callback did not complete the order:', {
          orderId: order._id.toString(),
          status: existing?.status,
        });
      }
    }

    return acknowledgeCallback(res);
  } catch (err) {
    console.error('M-Pesa callback processing error:', err);

    // Signal an internal processing failure instead of falsely acknowledging it.
    return res.status(500).json({
      ResultCode: 1,
      ResultDesc: 'Callback processing failed.',
    });
  }
});

/**
 * Interpret Safaricom STK Query response.
 *
 * This is informational only.
 * STK Query does not independently complete or fail an order.
 */
const interpretStkQuery = (data) => {
  if (
    !data ||
    data.ResultCode === undefined ||
    data.ResultCode === null ||
    data.ResultCode === ''
  ) {
    return 'pending';
  }

  return String(data.ResultCode) === '0' ? 'paid' : 'failed';
};

/**
 * Check payment status.
 *
 * STK Query is used for status visibility.
 * The verified callback remains the authority for completing orders.
 */
router.get('/status/:checkoutRequestId', protect, async (req, res) => {
  try {
    let order = await Order.findOne({
      checkoutRequestId: req.params.checkoutRequestId,
      user: req.user._id,
      paymentMethod: 'mpesa',
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found.',
      });
    }

    const createdAt = new Date(order.createdAt).getTime();
    const age = Date.now() - createdAt;

    if (
      order.status === 'pending' &&
      Number.isFinite(age) &&
      age > QUERY_AFTER_MS &&
      age < QUERY_UNTIL_MS &&
      order.checkoutRequestId
    ) {
      // Atomically limit simultaneous and frequent STK queries.
      const now = new Date();

      const claimed = await Order.findOneAndUpdate(
        {
          _id: order._id,
          status: 'pending',
          $or: [
            { lastQueryAt: { $exists: false } },
            { lastQueryAt: null },
            {
              lastQueryAt: {
                $lt: new Date(now.getTime() - QUERY_EVERY_MS),
              },
            },
          ],
        },
        {
          $set: {
            lastQueryAt: now,
          },
        },
        {
          new: true,
        }
      );

      if (claimed) {
        try {
          const queryResponse = await stkQuery(
            claimed.checkoutRequestId
          );

          const verdict = interpretStkQuery(queryResponse);

          console.log('M-Pesa STK Query result:', {
            orderId: order._id.toString(),
            verdict,
            resultCode: queryResponse?.ResultCode,
            resultDesc: queryResponse?.ResultDesc,
          });

          // Do not complete or fail the order here.
          // The callback must verify receipt and amount first.
        } catch (queryError) {
          console.error(
            'M-Pesa STK Query error:',
            queryError.message
          );
        }

        // Always reload to reflect any callback that arrived during the query.
        order = await Order.findById(order._id);

        if (!order) {
          return res.status(404).json({
            success: false,
            message: 'Order not found.',
          });
        }
      }
    }

    return res.json({
      success: true,
      orderId: order._id,
      orderRef: order.orderRef,
      status: order.status,
      downloadToken:
        order.status === 'completed' ? order.downloadToken : null,
    });
  } catch (err) {
    console.error('PAYMENT STATUS ERROR:', err);

    return res.status(500).json({
      success: false,
      message: 'Unable to check payment status.',
    });
  }
});

module.exports = router;
module.exports.interpretStkQuery = interpretStkQuery;
