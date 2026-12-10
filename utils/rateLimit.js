// Tiny in-memory limiter (per IP). Enough to blunt brute force on login / licence checks.
// Behind several server instances use a shared limiter at your proxy instead.
module.exports = function rateLimit({ windowMs = 60000, max = 60, message = 'Too many requests. Slow down.' } = {}) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset <= now) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    if (process.env.NODE_ENV === 'test') return next();
    const now = Date.now();
    const k = req.ip;
    let h = hits.get(k);
    if (!h || h.reset <= now) { h = { n: 0, reset: now + windowMs }; hits.set(k, h); }
    if (++h.n > max) return res.status(429).json({ success: false, valid: false, message });
    next();
  };
};
