const { APP_ORIGIN, production } = require('../config');
function allowedOrigin(req) {
  // The trusted local Vite proxy terminates TLS before forwarding to loopback HTTP.
  const scheme = process.env.CHECKPOINT_HTTPS_CERT && process.env.CHECKPOINT_HTTPS_KEY ? 'https' : req.protocol;
  const expected = APP_ORIGIN || `${scheme}://${req.headers.host}`;
  return !req.headers.origin || req.headers.origin === expected;
}
function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  });
  if (production) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
}
function sameOrigin(req, res, next) {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    if (!allowedOrigin(req) || req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).json({ error: 'Origem da requisição não autorizada.' });
    const type = req.headers['content-type'] || '';
    if (req.headers['content-length'] && req.headers['content-length'] !== '0' && !type.startsWith('application/json') && !type.startsWith('multipart/form-data')) return res.status(415).json({ error: 'Use JSON ou formulário de upload.' });
  }
  next();
}
function rateLimit({ max = 120, windowMs = 60000, key = req => req.ip } = {}) {
  const counters = new Map();
  let lastSweep = Date.now();
  return (req, res, next) => {
    const now = Date.now();
    if (now - lastSweep > windowMs) {
      for (const [id, entry] of counters) if (entry.until <= now) counters.delete(id);
      lastSweep = now;
    }
    const id = key(req);
    let entry = counters.get(id);
    if (!entry || entry.until <= now) { entry = { count: 0, until: now + windowMs }; counters.set(id, entry); }
    if (++entry.count > max) {
      res.set('Retry-After', String(Math.ceil((entry.until - now) / 1000)));
      return res.status(429).json({ error: 'Muitas tentativas. Aguarde um pouco antes de tentar novamente.' });
    }
    next();
  };
}
module.exports = { securityHeaders, sameOrigin, allowedOrigin, rateLimit };
