const crypto = require('crypto');
const Order = require('../models/Order');
const User = require('../models/User');
const mongoose = require('mongoose');
const License = require('../models/License');
const licensing = require('./licensing');

/**
 * Issue (or fetch) the single licence for a paid order. Idempotent on the
 * licensing side (keyed by NQ-<orderId>), so concurrent/duplicate calls are safe.
 * A failure never un-pays the order; it is recorded and retried later.
 */
async function ensureLicense(order, approvedBy) {
  // Already has a REAL licence in this database? Nothing to do. (An id left over from an old
  // external licensing service does not count: it is repaired below.)
  if (order.licenseId && mongoose.Types.ObjectId.isValid(order.licenseId) && (await License.exists({ _id: order.licenseId }))) return order;
  try {
    const reference = order.mpesaReceiptNumber || order.paypalTransactionId || `ORDER-${order._id}`;
    const { license } = await licensing.issueForOrder(order, { reference, actor: approvedBy });
    return await Order.findByIdAndUpdate(
      order._id,
      { $set: { licenseId: String(license._id), licenseStatus: license.status }, $unset: { licenseError: '' } },
      { new: true }
    );
  } catch (err) {
    console.error('LICENSE ISSUE ERROR for order', order._id.toString(), err.message);
    await Order.updateOne({ _id: order._id }, { $set: { licenseError: String(err.message).slice(0, 300) } });
    return order;
  }
}

/**
 * Atomically move an order to "completed". Only the first caller wins, so a
 * duplicate callback / double admin click cannot double-credit or double-issue.
 * Returns the updated order, or null if it was not in an allowed state.
 */
async function markOrderPaid(orderId, { fromStatuses, set = {}, approvedBy }) {
  const updated = await Order.findOneAndUpdate(
    { _id: orderId, status: { $in: fromStatuses } },
    {
      $set: {
        status: 'completed',
        paidAt: new Date(),
        downloadToken: crypto.randomBytes(32).toString('hex'),
        ...set,
      },
    },
    { new: true }
  );

  if (!updated) {
    // Already processed (duplicate callback). Make sure a completed order has its licence.
    const existing = await Order.findById(orderId);
    if (existing && existing.status === 'completed' && !existing.licenseId) {
      await ensureLicense(existing, approvedBy);
    }
    return null;
  }

  // Purchase history is informational: a failure here must never block licence issuance.
  try {
    // Conditional on "no entry for this order yet": a repeated/concurrent completion cannot double-record.
    await User.updateOne(
      { _id: updated.user, 'purchases.orderId': { $ne: updated._id.toString() } },
      {
        $push: {
          purchases: {
            productKey: updated.productKey,
            productName: updated.productName,
            amount: updated.amount,
            paidAt: updated.paidAt,
            mpesaReceiptNumber: updated.mpesaReceiptNumber || updated.paypalTransactionId,
            orderId: updated._id.toString(),
          },
        },
      }
    );
  } catch (err) {
    console.error('purchase history update failed:', err.message);
  }

  return ensureLicense(updated, approvedBy);
}

const canDownload = (order) => order.status === 'completed' && order.licenseStatus !== 'revoked';

const newOrderRef = () => 'NQ-' + crypto.randomBytes(5).toString('hex').toUpperCase();

module.exports = { ensureLicense, markOrderPaid, canDownload, newOrderRef };
