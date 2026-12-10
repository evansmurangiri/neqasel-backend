// Create or promote an admin from the command line (no credentials are stored in this file).
//   node create-admin.js you@example.com "StrongPassword123" "Your Name"
// or with env vars:  ADMIN_EMAIL=... ADMIN_PASSWORD=... node create-admin.js
require('dotenv').config();
const dns = require('node:dns');
dns.setServers(['8.8.8.8', '8.8.4.4']);
const mongoose = require('mongoose');
const User = require('./models/User');

async function main() {
  const email = String(process.argv[2] || process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.argv[3] || process.env.ADMIN_PASSWORD;
  const name = process.argv[4] || process.env.ADMIN_NAME || 'NeQasel Admin';

  if (!email || !password || password.length < 8) {
    console.error('Usage: node create-admin.js <email> "<password, 8+ chars>" ["Name"]');
    process.exit(1);
  }

  await mongoose.connect(process.env.MONGO_URI);
  let user = await User.findOne({ email }).select('+password');
  if (!user) {
    user = new User({ name, email, password, role: 'admin' });
  } else {
    user.role = 'admin';
    user.password = password; // explicit: this script sets the password you give it
  }
  await user.save();
  console.log(`ADMIN READY -> ${user.email} (role: ${user.role}). Sign in with this email and password.`);
  await mongoose.disconnect();
}

main().catch((e) => { console.error('ERROR:', e.message); process.exit(1); });
