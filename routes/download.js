const express = require('express');
const path = require('path');
const fs = require('fs');
<<<<<<< HEAD
const mongoose = require('mongoose');
const AdmZip = require('adm-zip');
const Order = require('../models/Order');
const ProductFile = require('../models/ProductFile');
const DownloadLog = require('../models/DownloadLog');
const { protect } = require('../middleware/auth');
const { getProduct, downloadNameFor, LEGACY_FILES } = require('../utils/catalog');
const { canDownload } = require('../utils/orders');

const router = express.Router();

// Private storage, never served statically. Override with PRIVATE_FILES_DIR.
// Customer installation guide (contains no keys or private URLs, so it can also be public).
const GUIDE_PATH = path.join(__dirname, '../assets/NeQasel-Setup-Guide.pdf');
const GUIDE_NAME = 'NeQasel-Setup-Guide.pdf';

const FILES_DIR = process.env.PRIVATE_FILES_DIR || path.join(__dirname, '../private-files');

const log = (req, order, success, reason) =>
  DownloadLog.create({
    order: order?._id,
    user: req.user?._id,
    productKey: order?.productKey,
    success,
    reason,
    ip: req.ip,
    userAgent: String(req.headers['user-agent'] || '').slice(0, 200),
  }).catch((e) => console.error('download log failed:', e.message));

async function deliver(req, res, order) {
  // 404 (not 403) for other people's orders so order ids cannot be probed.
  if (!order) {
    await log(req, null, false, 'order not found / not owned');
    return res.status(404).json({ success: false, message: 'Order not found.' });
  }
  if (!canDownload(order)) {
    await log(req, order, false, `not downloadable (status=${order.status}, license=${order.licenseStatus || '-'})`);
    return res.status(403).json({
      success: false,
      message: order.status === 'completed'
        ? 'This licence has been deactivated. Contact support.'
        : 'Payment has not been confirmed for this order.',
    });
  }

  const product = await getProduct(order.productKey); // active or not: past buyers keep access
  const baseName = downloadNameFor(product ? product.name : order.productName);
  let filePath;
  let downloadName;
  let bundleExt = null; // set when the file comes from an admin upload

  const record = await ProductFile.findOne({ productKey: order.productKey });
  if (record) {
    filePath = path.join(FILES_DIR, record.storedName); // storedName is server-generated hex + extension
    downloadName = `${baseName}${path.extname(record.originalName).toLowerCase()}`;
    bundleExt = path.extname(record.originalName).toLowerCase();
  } else if (LEGACY_FILES[order.productKey]) {
    // Legacy fallback so existing customers keep working until an .ex5 is uploaded.
    filePath = path.join(FILES_DIR, LEGACY_FILES[order.productKey]);
    downloadName = LEGACY_FILES[order.productKey];
  }

  if (!filePath || !fs.existsSync(filePath)) {
    await log(req, order, false, 'file missing');
    return res.status(404).json({ success: false, message: 'File not available yet. Contact support.' });
  }

  await Order.updateOne({ _id: order._id }, { $inc: { downloadCount: 1 } });
  await log(req, order, true, record ? 'ok' : 'ok (legacy file)');

  // Admin-uploaded products are delivered as ONE zip: the compiled .ex5 (or the uploaded
  // compiled bundle) plus the setup guide PDF. Legacy files are sent as they are.
  if (bundleExt) {
    const zip = bundleExt === '.zip' ? new AdmZip(filePath) : new AdmZip();
    if (bundleExt !== '.zip') zip.addLocalFile(filePath, '', `${baseName}.ex5`);
    if (fs.existsSync(GUIDE_PATH) && !zip.getEntry(GUIDE_NAME)) zip.addLocalFile(GUIDE_PATH, '', GUIDE_NAME);
    res.set({
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${baseName}.zip"`,
      'Cache-Control': 'no-store',
    });
    return res.send(zip.toBuffer());
  }
  return res.download(filePath, downloadName);
}

// GET /api/download/guide/setup - public setup guide PDF (no secrets inside)
router.get('/guide/setup', (req, res) => {
  if (!fs.existsSync(GUIDE_PATH)) return res.status(404).json({ success: false, message: 'Guide not available.' });
  res.download(GUIDE_PATH, GUIDE_NAME);
});

// GET /api/download/order/:orderId  - authenticated; order must belong to the caller
router.get('/order/:orderId', protect, async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.orderId)) {
      return res.status(404).json({ success: false, message: 'Order not found.' });
    }
    const order = await Order.findOne({ _id: req.params.orderId, user: req.user._id });
    return await deliver(req, res, order);
  } catch (err) {
    console.error('DOWNLOAD ERROR:', err);
    res.status(500).json({ success: false, message: 'Download failed.' });
  }
});

// GET /api/download/:token  - legacy route kept for the existing frontend; same checks.
router.get('/:token', protect, async (req, res) => {
  try {
    const order = await Order.findOne({ downloadToken: req.params.token, user: req.user._id });
    return await deliver(req, res, order);
  } catch (err) {
    console.error('DOWNLOAD ERROR:', err);
    res.status(500).json({ success: false, message: 'Download failed.' });
  }
});

module.exports = router;
module.exports.FILES_DIR = FILES_DIR;
=======
const Order = require('../models/Order');
const { protect } = require('../middleware/auth');

const router = express.Router();

const FILES_DIR = path.join(__dirname, '../private-files');

// GET /api/download/:token
router.get('/:token', protect, async (req, res) => {
  try {
    const order = await Order.findOne({
      downloadToken: req.params.token,
      user: req.user._id,
      status: 'completed',
    });

    if (!order) {
      return res.status(403).json({ success: false, message: 'Invalid or expired download link.' });
    }

    const PRODUCTS = {
      comrades: 'comrades-masterset.zip',
      majiq:    'masterset-majiq.zip',
    };

    const filename = PRODUCTS[order.productKey];
    const filePath = path.join(FILES_DIR, filename);

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'File not found. Contact support.' });
    }

    order.downloadCount += 1;
    await order.save();

    res.download(filePath, filename);
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

module.exports = router;
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
