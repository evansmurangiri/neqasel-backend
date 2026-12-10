const express = require('express');
const licensing = require('../utils/licensing');
const rateLimit = require('../utils/rateLimit');

const router = express.Router();

// POST /api/licensing/verify   (called by the MT5 EA)
// body: { license_key, mt5_login, broker_server, product? }
router.post('/verify', rateLimit({ windowMs: 60000, max: 120 }), async (req, res) => {
  try {
    const { license_key, mt5_login, broker_server, product } = req.body || {};
    const ok = (v, max) => (typeof v === 'string' || typeof v === 'number') && String(v).length > 0 && String(v).length <= max;
    if (!ok(license_key, 200) || !ok(mt5_login, 50) || !ok(broker_server, 150) || (product != null && !ok(product, 50))) {
      return res.status(400).json({ valid: false, message: 'Malformed verification request.' });
    }
    // Always HTTP 200 for a well-formed request; the EA reads "valid".
    res.json(await licensing.verify(String(license_key), String(mt5_login), String(broker_server), product));
  } catch (err) {
    console.error('VERIFY ERROR:', err.message);
    res.status(500).json({ valid: false, message: 'Licensing service error.' });
  }
});

module.exports = router;
