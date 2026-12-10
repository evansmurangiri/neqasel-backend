const mongoose = require('mongoose');

// One licence per paid order. Lives in the same MongoDB as users/orders (no second backend).
const accountSchema = new mongoose.Schema({
  login:        { type: String, required: true },
  server:       { type: String, required: true },
  label:        { type: String },
  registeredAt: { type: Date, default: Date.now },
});

const licenseSchema = new mongoose.Schema({
  order:       { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, unique: true }, // 1 licence per order
  user:        { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  productKey:  { type: String, required: true },
  productName: { type: String, required: true },
  family:      { type: String, default: 'neqasel' }, // what the EA sends as "product"

  keyHash: { type: String, required: true, unique: true }, // SHA-256 of the key: used for lookups
  keyEnc:  { type: String },                               // AES-256-GCM copy so the owner can view their key

  status:      { type: String, enum: ['active', 'revoked'], default: 'active' },
  maxAccounts: { type: Number, required: true, min: 1 },  // stored per licence, enforced in the update itself
  accounts:    { type: [accountSchema], default: [] },     // ACTIVE accounts only

  history: [{ // replacement history
    oldLogin: String, oldServer: String, newLogin: String, newServer: String, reason: String,
    at: { type: Date, default: Date.now },
  }],
  events: [{ // audit trail
    type: { type: String }, login: String, server: String, detail: String, actor: String,
    at: { type: Date, default: Date.now },
  }],

  paymentMethod:    String,
  paymentReference: String,
  issuedAt:  { type: Date, default: Date.now },
  revokedAt: { type: Date },
});

module.exports = mongoose.model('License', licenseSchema);
