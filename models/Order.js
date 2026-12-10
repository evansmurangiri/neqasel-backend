
const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },

  productKey: {
    type: String,
    required: true,
  },

  productName: {
    type: String,
    required: true,
  },

  amount: {
    type: Number,
    required: true,
  },

  currency: {
    type: String,
    default: 'KES',
  },

  paymentMethod: {
    type: String,
    enum: ['mpesa', 'paypal'],
    default: 'mpesa',
  },

  phone: {
    type: String,
    required: function () {
      return this.paymentMethod !== 'paypal';
    },
  },

  orderRef: {
    type: String,
    unique: true,
    sparse: true,
  },

  // M-Pesa payment details
  checkoutRequestId: {
    type: String,
  },

  merchantRequestId: {
    type: String,
  },

  mpesaReceiptNumber: {
    type: String,
  },

  // PayPal transaction details
  paypalTransactionId: {
    type: String,
    unique: true,
    sparse: true,
  },

  paypalPayerEmail: {
    type: String,
  },

  paypalCustomerNote: {
    type: String,
  },

  paypalSubmittedAt: {
    type: Date,
  },

  paypalReceivedAmount: {
    type: Number,
  },

  // Manual review
  adminNote: {
    type: String,
  },

  reviewedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },

  reviewedAt: {
    type: Date,
  },

  requirementsAcceptedAt: {
    type: Date,
  },

  lastQueryAt: {
    type: Date,
  },

  verifiedVia: {
    type: String,
  },

  status: {
    type: String,
    enum: [
      'pending',
      'awaiting_verification',
      'completed',
      'failed',
      'cancelled',
      'rejected',
    ],
    default: 'pending',
  },

  // Licensing details
  licenseId: {
    type: String,
  },

  licenseStatus: {
    type: String,
  },

  licenseError: {
    type: String,
  },

  downloadCount: {
    type: Number,
    default: 0,
  },

  downloadToken: {
    type: String,
  },

  createdAt: {
    type: Date,
    default: Date.now,
  },

  paidAt: {
    type: Date,
  },
});

orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ checkoutRequestId: 1 });

module.exports = mongoose.model('Order', orderSchema);
