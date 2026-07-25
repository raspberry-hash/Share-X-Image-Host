const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { users, sessions } = require('./db');

const DEFAULT_JWT_SECRET = 'change-me-in-production-use-long-random-string';
const JWT_SECRET = process.env.JWT_SECRET || DEFAULT_JWT_SECRET;
const SESSION_DAYS = 30;

// A deployment running with the hardcoded default secret means anyone can
// forge a valid session token for any user — this is a real, live
// vulnerability, not a hypothetical one. Refuse to boot with it in
// production; just warn loudly everywhere else so local dev still works.
if (JWT_SECRET === DEFAULT_JWT_SECRET) {
  if (process.env.NODE_ENV === 'production') {
    console.error(`
  ✖ FATAL: JWT_SECRET is not set while NODE_ENV=production.
    Anyone can forge valid login sessions until you set a real one.
    Generate one:  node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
    Then set JWT_SECRET=<that value> in your .env file.
`);
    process.exit(1);
  } else {
    console.warn('\n  ⚠  JWT_SECRET is not set — using an insecure default. Fine for local dev, never for production.\n');
  }
}

async function hashPassword(password) {
  return bcrypt.hash(password, 12);
}

async function verifyPassword(password, hash) {
  return bcrypt.compare(password, hash);
}

function generateToken(userId) {
  return jwt.sign({ uid: userId, iat: Date.now() }, JWT_SECRET, { expiresIn: `${SESSION_DAYS}d` });
}

function verifyToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET);
  } catch {
    return null;
  }
}

// Short-lived token issued after password check when a user has 2FA enabled.
// It carries no session/cookie privileges by itself — only a valid TOTP code
// exchanged against it (see POST /api/auth/2fa/login) yields a real session.
function generatePending2FAToken(userId) {
  return jwt.sign({ uid: userId, pending2fa: true }, JWT_SECRET, { expiresIn: '5m' });
}

function verifyPending2FAToken(token) {
  const payload = verifyToken(token);
  if (!payload || !payload.pending2fa) return null;
  return payload;
}

async function createSession(userId, req) {
  const token = generateToken(userId);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString();
  sessions.create({
    id: uuidv4(),
    user_id: userId,
    token,
    ip: req.ip,
    user_agent: req.headers['user-agent'] || null,
    expires_at: expiresAt,
  });
  return token;
}

// Middleware: require session cookie or Bearer token
async function requireAuth(req, res, next) {
  let token = req.cookies?.token;
  if (!token && req.headers.authorization?.startsWith('Bearer ')) {
    token = req.headers.authorization.slice(7);
  }

  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  const payload = verifyToken(token);
  if (!payload) return res.status(401).json({ error: 'Invalid or expired token' });

  const session = sessions.getByToken(token);
  if (!session) return res.status(401).json({ error: 'Session expired' });

  const user = users.getById(payload.uid);
  if (!user || user.banned) return res.status(401).json({ error: 'Account suspended' });

  users.update(user.id, { last_seen: new Date().toISOString() });
  req.user = user;
  req.token = token;
  next();
}

// Middleware: require API key header
function requireApiKey(req, res, next) {
  const key = req.headers['x-api-key'] || req.headers['authorization']?.replace('Bearer ', '');
  if (!key) return res.status(401).json({ error: 'API key required' });
  const user = users.getByApiKey(key);
  if (!user) return res.status(401).json({ error: 'Invalid API key' });
  if (user.banned) return res.status(403).json({ error: 'Account suspended' });
  req.user = user;
  next();
}

// Middleware: web session OR api key
function requireAuthOrKey(req, res, next) {
  const apiKey = req.headers['x-api-key'];
  if (apiKey) return requireApiKey(req, res, next);
  return requireAuth(req, res, next);
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    if (!roles.includes(req.user.role)) return res.status(403).json({ error: 'Forbidden' });
    next();
  };
}

// Optionally attach user if token present, don't fail if not
function optionalAuth(req, res, next) {
  let token = req.cookies?.token;
  if (!token && req.headers.authorization?.startsWith('Bearer ')) {
    token = req.headers.authorization.slice(7);
  }
  if (token) {
    const payload = verifyToken(token);
    if (payload) {
      const session = sessions.getByToken(token);
      if (session) {
        const user = users.getById(payload.uid);
        if (user && !user.banned) req.user = user;
      }
    }
  }
  next();
}

module.exports = {
  hashPassword, verifyPassword, createSession, requireAuth, requireApiKey, requireAuthOrKey, requireRole, optionalAuth,
  generatePending2FAToken, verifyPending2FAToken,
};
