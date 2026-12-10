const mongoose = require('mongoose');

const downloadLogSchema = new mongoose.Schema({
  order:      { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
  user:       { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  productKey: { type: String },
  success:    { type: Boolean, required: true },
  reason:     { type: String },
  ip:         { type: String },
  userAgent:  { type: String },
  createdAt:  { type: Date, default: Date.now, index: true },
});

module.exports = mongoose.model('DownloadLog', downloadLogSchema);
