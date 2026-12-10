const mongoose = require('mongoose');

// Small key/value store for editable site text (e.g. the comparison blurb).
module.exports = mongoose.model('Setting', new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  value: { type: String, default: '' },
  updatedAt: { type: Date, default: Date.now },
}));
