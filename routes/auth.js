
const express = require('express');
const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const User = require('../models/User');
const { protect } = require('../middleware/auth');
const rateLimit = require('../utils/rateLimit');

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  message: 'Too many attempts. Try again in a few minutes.',
});

const normEmail = (email) => String(email || '').trim().toLowerCase();

const router = express.Router();
const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const signToken = (id) =>
  jwt.sign(
    { id },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRE }
  );

// POST /api/auth/register
router.post('/register', authLimiter, async (req, res) => {
  try {
    const { name, password, phone } = req.body;
    const email = normEmail(req.body.email);

    if (!name || !email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide name, email and password.',
      });
    }

    if (String(password).length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters.',
      });
    }

    const existing = await User.findOne({ email });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'Email already registered.',
      });
    }

    // Never accept an admin role from public registration.
    const user = await User.create({
      name: String(name).trim(),
      email,
      password,
      phone,
    });

    const token = signToken(user._id);

    res.status(201).json({
      success: true,
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

// POST /api/auth/login
router.post('/login', authLimiter, async (req, res) => {
  try {
    const password = req.body.password;
    const email = normEmail(req.body.email);

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and password.',
      });
    }

    const user = await User.findOne({ email }).select('+password');

    if (!user || !(await user.comparePassword(password))) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password.',
      });
    }

    const token = signToken(user._id);

    res.json({
      success: true,
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (err) {
    res.status(500).json({
      success: false,
      message: err.message,
    });
  }
});

// POST /api/auth/google
router.post('/google', authLimiter, async (req, res) => {
  try {
    const { credential } = req.body;

    if (!credential || !process.env.GOOGLE_CLIENT_ID) {
      return res.status(400).json({
        success: false,
        message: 'Google credentials are missing.',
      });
    }

    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const {
      name,
      email: rawEmail,
      picture,
      sub,
      email_verified,
    } = ticket.getPayload();

    const email = normEmail(rawEmail);

    if (!email || email_verified !== true) {
      return res.status(401).json({
        success: false,
        message: 'Your Google email is not verified.',
      });
    }

    const isOwner =
      !!process.env.ADMIN_EMAIL &&
      email === normEmail(process.env.ADMIN_EMAIL);

    let user = await User.findOne({ email });

    if (user) {
      if (isOwner && user.role !== 'admin') {
        user.role = 'admin';
        await user.save();
      }

      const token = signToken(user._id);

      return res.json({
        success: true,
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
        },
      });
    }

    user = await User.create({
      name,
      email,
      password: `google_${sub}_${Date.now()}`,
      googleId: sub,
      avatar: picture,
      role: isOwner ? 'admin' : 'user',
    });

    const token = signToken(user._id);

    res.status(201).json({
      success: true,
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
      },
    });
  } catch (err) {
    console.error('Google auth error:', err.message);

    res.status(401).json({
      success: false,
      message: 'Google authentication failed.',
    });
  }
});

// GET /api/auth/me
router.get('/me', protect, async (req, res) => {
  res.json({
    success: true,
    user: req.user,
  });
});

module.exports = router;
