const mongoose = require('mongoose');

// The approved compiled product for each sellable product key.
// storedName is a random server-generated name inside the private directory.
const productFileSchema = new mongoose.Schema({
  productKey:   { type: String, required: true, unique: true },
  originalName: { type: String, required: true },
  storedName:   { type: String, required: true },
  sha256:       { type: String, required: true },
  size:         { type: Number, required: true },
  version:      { type: String },
  uploadedBy:   { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  uploadedAt:   { type: Date, default: Date.now },
});

module.exports = mongoose.model('ProductFile', productFileSchema);
