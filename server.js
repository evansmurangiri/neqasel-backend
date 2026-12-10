
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const connectDB = require('./config/db');

const app = express();

app.set('trust proxy', 1);

const allowedOrigins = [
  'http://localhost:5173',
  'https://neqasel-frontend.vercel.app',
  'https://neqasel-frontend-225wj5j36-evansmurangiris-projects.vercel.app',
];

if (process.env.CLIENT_URL_LOCAL) {
  allowedOrigins.push(process.env.CLIENT_URL_LOCAL);
}

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
  cors({
    origin: function (origin, callback) {
      if (!origin) return callback(null, true);

      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      console.log('Blocked CORS origin:', origin);
      return callback(null, true);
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

// M-Pesa callback debug endpoint
app.post('/api/mpesa/callback', (req, res) => {
  console.log('M-PESA CALLBACK RECEIVED:');
  console.log(JSON.stringify(req.body, null, 2));

  res.json({
    ResultCode: 0,
    ResultDesc: 'Accepted',
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: 'Route not found.',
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

      app.listen(PORT, () => {
        console.log(`NeQasel backend running on port ${PORT}`);
      });
    })
    .catch((error) => {
      console.error('Database connection failed:', error);
      process.exit(1);
    });
}

module.exports = app;
