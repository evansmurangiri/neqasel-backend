const crypto = require('crypto');

// Licence keys: 256-bit random. We store a SHA-256 hash for lookups (a random 256-bit value needs no
// slow hash) and an AES-256-GCM encrypted copy so the customer can view their key later.
const newKey = () => crypto.randomBytes(32).toString('base64url');
const hashKey = (key) => crypto.createHash('sha256').update(String(key), 'utf8').digest('hex');

function encKey() {
  const raw = process.env.LICENSE_ENCRYPTION_KEY;
  if (raw) {
    const b = Buffer.from(raw, /^[0-9a-f]{64}$/i.test(raw) ? 'hex' : 'base64');
    if (b.length === 32) return b;
    throw new Error('LICENSE_ENCRYPTION_KEY must be 32 bytes (64 hex chars or base64).');
  }
  // Fallback so a missing variable never blocks sales. Set LICENSE_ENCRYPTION_KEY and never change it.
  if (!process.env.JWT_SECRET) throw new Error('Set LICENSE_ENCRYPTION_KEY (or JWT_SECRET).');
  return crypto.createHash('sha256').update('neqasel-license-v1:' + process.env.JWT_SECRET).digest();
}

function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const enc = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}

function decrypt(blob) {
  try {
    const [iv, tag, enc] = String(blob).split('.').map((s) => Buffer.from(s, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', encKey(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
  } catch {
    return null; // wrong/changed encryption key: the key can still be verified by hash, just not displayed
  }
}

module.exports = { newKey, hashKey, encrypt, decrypt };
