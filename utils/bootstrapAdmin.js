const User = require('../models/User');

/**
 * Makes sure the owner can always log in as admin.
 *   ADMIN_EMAIL + ADMIN_PASSWORD set in the server environment:
 *     - no such user  -> the admin account is created
 *     - user exists   -> promoted to admin (password untouched unless ADMIN_RESET_PASSWORD=true)
 * The values come from YOUR server environment only, so nobody else can use this to become admin.
 */
async function ensureAdminFromEnv() {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email) return null;

  let user = await User.findOne({ email }).select('+password');
  if (!user) {
    if (!password || password.length < 8) {
      console.error('⚠️  ADMIN_EMAIL is set but ADMIN_PASSWORD is missing or shorter than 8 characters: admin not created.');
      return null;
    }
    user = await User.create({ name: process.env.ADMIN_NAME || 'NeQasel Admin', email, password, role: 'admin' });
    console.log(`✅ Admin account created for ${email}`);
    return user;
  }

  let changed = false;
  if (user.role !== 'admin') { user.role = 'admin'; changed = true; }
  if (process.env.ADMIN_RESET_PASSWORD === 'true' && password && password.length >= 8) { user.password = password; changed = true; }
  if (changed) { await user.save(); console.log(`✅ ${email} is now an admin`); }
  return user;
}

module.exports = { ensureAdminFromEnv };
