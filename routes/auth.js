const express = require('express');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
<<<<<<< HEAD
const rateLimit = require('../utils/rateLimit');

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 40, message: 'Too many attempts. Try again in a few minutes.' });
const normEmail = (e) => String(e || '').trim().toLowerCase();
=======
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c

const router = express.Router();
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const signToken = (id) =>
  jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRE });

// POST /api/auth/register
<<<<<<< HEAD
router.post('/register', authLimiter, async (req, res) => {
  try {
    const { name, password, phone } = req.body;
    const email = normEmail(req.body.email);
=======
router.post('/register', async (req, res) => {
  try {
    const { name, email, password, phone } = req.body;
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c

    if (!name || !email || !password) {
      return res.status(400).json({ success: false, message: 'Please provide name, email and password.' });
    }

    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(400).json({ success: false, message: 'Email already registered.' });
    }

<<<<<<< HEAD
    if (String(password).length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters.' });
    }

    // Role is never taken from the request: customers always register as "user".
    const user = await User.create({ name: String(name).trim(), email, password, phone });
=======
    const user = await User.create({ name, email, password, phone });
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
    const token = signToken(user._id);

    res.status(201).json({
      success: true,
      token,
      user: { id: user._id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/auth/login
<<<<<<< HEAD
router.post('/login', authLimiter, async (req, res) => {
  try {
    const { password } = req.body;
    const email = normEmail(req.body.email);
=======
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c

    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Please provide email and password.' });
    }

    const user = await User.findOne({ email }).select('+password');
    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    const token = signToken(user._id);

    res.json({
      success: true,
      token,
      user: { id: user._id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/auth/google
router.post('/google', async (req, res) => {
  try {
    const { credential } = req.body;

    // Verify Google token
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

<<<<<<< HEAD
    const { name, email: rawEmail, picture, sub, email_verified } = ticket.getPayload();
    const email = String(rawEmail || '').toLowerCase();
    if (!email || email_verified === false) {
      return res.status(401).json({ success: false, message: 'Your Google email is not verified.' });
    }
    const isOwner = !!process.env.ADMIN_EMAIL && email === process.env.ADMIN_EMAIL.trim().toLowerCase();
=======
    const { name, email, picture, sub } = ticket.getPayload();
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c

    // Check if user exists
    let user = await User.findOne({ email });

    if (user) {
<<<<<<< HEAD
      // The verified Google address of the owner (ADMIN_EMAIL) is always an admin.
      if (isOwner && user.role !== 'admin') { user.role = 'admin'; await user.save(); }
=======
      // User exists — just log them in
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
      const token = signToken(user._id);
      return res.json({
        success: true,
        token,
        user: { id: user._id, name: user.name, email: user.email, role: user.role },
      });
    }

    // New user — create account (no password needed for Google users)
    user = await User.create({
      name,
      email,
      password: `google_${sub}_${Date.now()}`, // random password they'll never use
      googleId: sub,
      avatar: picture,
<<<<<<< HEAD
      role: isOwner ? 'admin' : 'user',
=======
>>>>>>> ca938767c1d93d31d4641313dea0282334e6cd5c
    });

    const token = signToken(user._id);

    res.status(201).json({
      success: true,
      token,
      user: { id: user._id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    console.error('Google auth error:', err.message);
    res.status(401).json({ success: false, message: 'Google authentication failed.' });
  }
});

// GET /api/auth/me
router.get('/me', protect, async (req, res) => {
  res.json({ success: true, user: req.user });
});

module.exports = router;