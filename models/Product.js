const mongoose = require('mongoose');

// Sellable bots. Orders copy name/price at purchase time, so editing a product never changes old orders.
const productSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, match: /^[a-z0-9][a-z0-9-]{1,30}$/ }, // permanent
  name: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, trim: true, maxlength: 300, default: '' },
  features: { type: [String], default: [] },
  // Storefront presentation (all editable in Admin > Products)
  theme:    { type: String, enum: ['blue', 'purple', 'green', 'amber'], default: 'green' },
  icon:     { type: String, enum: ['bolt', 'star', 'chart', 'shield', 'rocket'], default: 'bolt' },
  badge:    { type: String, trim: true, maxlength: 30, default: '' },      // e.g. "Most Popular"
  highlight:{ type: Boolean, default: false },                              // green outlined card
  buttonText: { type: String, trim: true, maxlength: 30, default: 'Purchase Now' },
  compareLabel: { type: String, trim: true, maxlength: 20, default: '' },   // column title in the comparison table
  compareFeatures: { type: [String], default: [] },
  requirements: { type: [String], default: [] },                            // recommended trading conditions shown before buying                         // what this bot includes (comparison table)
  priceKes: { type: Number, required: true, min: 1 },
  priceUsd: { type: Number, min: 0.5, default: null }, // null = PayPal unavailable for this bot
  active: { type: Boolean, default: true },
  sortOrder: { type: Number, default: 100 },
  history: [{
    at: { type: Date, default: Date.now },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    byEmail: String,
    field: String,
    from: mongoose.Schema.Types.Mixed,
    to: mongoose.Schema.Types.Mixed,
  }],
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now },
});

module.exports = mongoose.model('Product', productSchema);
