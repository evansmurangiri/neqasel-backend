
const dns = require('dns');

// Fix MongoDB Atlas SRV DNS resolution on local development machines.
// Use Google DNS and Cloudflare DNS instead of the router's DNS resolver.
if (process.env.NODE_ENV !== 'production') {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
}

require('dotenv').config();

const express = require('express');
const cors = require('cors');
const connectDB = require('./config/db');

const app = express();

app.set('trust proxy', 1);

const allowedOrigins = [
  'http://localhost:5173',
  'https://neqasel-frontend.vercel.app',
];

// Extra origins, comma-separated.
[process.env.CLIENT_URL_LOCAL, process.env.CLIENT_URLS]
  .filter(Boolean)
  .flatMap((value) => value.split(','))
  .map((value) => value.trim().replace(/\/$/, ''))
  .filter(Boolean)
  .forEach((origin) => allowedOrigins.push(origin));

// Vercel preview deployments of this project.
const vercelPreview =
  /^https:\/\/neqasel-frontend-[a-z0-9-]+-evansmurangiris-projects\.vercel\.app$/;

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

app.use(
  cors({
    origin(origin, callback) {
      // Server-to-server calls have no Origin header.
      if (!origin) return callback(null, true);

      if (allowedOrigins.includes(origin) || vercelPreview.test(origin)) {
        return callback(null, true);
      }

      console.warn('Blocked CORS origin:', origin);
      return callback(null, false);
    },
    credentials: true,
  })
);

// API routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/mpesa', require('./routes/mpesa'));
app.use('/api/download', require('./routes/download'));
app.use('/api/products', require('./routes/products'));
app.use('/api/licensing', require('./routes/licensing'));
app.use('/api/paypal', require('./routes/paypal'));
app.use('/api/orders', require('./routes/orders'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/bookings', require('./routes/bookings'));

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    success: true,
    message: 'NeQasel API running',
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found.',
  });
});

// Error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({
      success: false,
      message: 'Invalid JSON body.',
    });
  }

  console.error('Unhandled error:', err);

  return res.status(err.status || 500).json({
    success: false,
    message: 'Server error.',
  });
});

const PORT = process.env.PORT || 5000;

// Only connect and listen when this file is run directly.
// This allows tests to import the Express app safely.
if (require.main === module) {
  connectDB()
    .then(async () => {
      console.log('MongoDB Connected');

      try {
        await require('./utils/bootstrapAdmin').ensureAdminFromEnv();
      } catch (error) {
        console.error('Admin bootstrap failed:', error.message);
      }

      app.listen(PORT, '0.0.0.0', () => {
        console.log(`NeQasel backend running on port ${PORT}`);
      });
    })
    .catch((error) => {
      console.error('Database connection failed:', error);
      process.exit(1);
    });
}

module.exports = app;
