const mongoose = require('mongoose');

const orderSchema = new mongoose.Schema({
<<<<<<< HEAD
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  productKey:  { type: String, required: true },
  productName: { type: String, required: true },
  amount:      { type: Number, required: true },
  currency:    { type: String, default: 'KES' }, // existing orders are KES
  // Existing documents have no paymentMethod and are M-Pesa orders.
  paymentMethod: { type: String, enum: ['mpesa', 'paypal'], default: 'mpesa' },
  phone: {
    type: String,
    required: function () { return this.paymentMethod !== 'paypal'; },
  },

  // Customer-facing reference (PayPal payers must quote it).
  orderRef: { type: String, unique: true, sparse: true },

  // M-Pesa
  checkoutRequestId:  { type: String },
  merchantRequestId:  { type: String },
  mpesaReceiptNumber: { type: String },

  // PayPal (manual confirmation; structure allows automatic verification later)
  paypalTransactionId: { type: String, unique: true, sparse: true },
  paypalPayerEmail:    { type: String },
  paypalCustomerNote:  { type: String },
  paypalSubmittedAt:   { type: Date },
  paypalReceivedAmount:{ type: Number },

  // Manual review trail
  adminNote:  { type: String },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: { type: Date },

  requirementsAcceptedAt: { type: Date }, // buyer ticked "I have read the requirements"
  lastQueryAt: { type: Date }, // last time we asked Safaricom for this payment's result
  verifiedVia: { type: String }, // 'callback' | 'stk_query'

  status: {
    type: String,
    enum: ['pending', 'awaiting_verification', 'completed', 'failed', 'cancelled', 'rejected'],
    default: 'pending',
  },

  // Licensing (stored on the shared licensing service)
  licenseId:     { type: String },
  licenseStatus: { type: String },
  licenseError:  { type: String },

=======
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  productKey:  { type: String, required: true },
  productName: { type: String, required: true },
  amount:      { type: Number, required: true },
  phone:       { type: String, required: true },
  checkoutRequestId:  { type: String },
  merchantRequestId:  { type: String },
  mpesaReceiptNumber: { type: String },
  status: {
    type: String,
    enum: ['pending', 'completed', 'failed', 'cancelled'],
    default: 'pending',
  },
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
  downloadCount: { type: Number, default: 0 },
  downloadToken: { type: String },
  createdAt: { type: Date, default: Date.now },
  paidAt:    { type: Date },
});

<<<<<<< HEAD
orderSchema.index({ user: 1, createdAt: -1 });
orderSchema.index({ checkoutRequestId: 1 });

module.exports = mongoose.model('Order', orderSchema);
=======
module.exports = mongoose.model('Order', orderSchema);
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
