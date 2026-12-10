const express = require('express');
const { listProducts, getSettings, publicShape } = require('../utils/catalog');

const router = express.Router();

// GET /api/products - public: ACTIVE bots with current prices + editable site text.
router.get('/', async (req, res) => {
  try {
    const [products, settings] = await Promise.all([listProducts({ activeOnly: true }), getSettings()]);
    res.json({ success: true, products: products.map(publicShape), settings: { compareBlurb: settings.compareBlurb || '' } });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Could not load products.' });
  }
});

module.exports = router;
