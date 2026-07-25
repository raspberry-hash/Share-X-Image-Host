require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const path = require('path');

const { getDb, settings, users, files, shortUrls, ipBans } = require('./src/db');
const { deleteFile, getClientIp } = require('./src/utils');
const { optionalAuth } = require('./src/auth');
const authRoutes = require('./src/authRoutes');
const fileRoutes = require('./src/files');
const urlRoutes = require('./src/urls');
const adminRoutes = require('./src/admin');
const albumRoutes = require('./src/albums');
const profileRoutes = require('./src/profile');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
app.use(cors({ origin: process.env.ORIGIN || true, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ── Rate limiting ──────────────────────────────────────────────────────────────
app.use('/api/auth/login',    rateLimit({ windowMs: 15*60*1000, max: 20,  message: { error: 'Too many attempts' } }));
app.use('/api/auth/register', rateLimit({ windowMs: 60*60*1000, max: 10,  message: { error: 'Too many registrations' } }));
app.use('/api/auth/verify-email',        rateLimit({ windowMs: 15*60*1000, max: 15, message: { error: 'Too many attempts — request a new code' } }));
app.use('/api/auth/resend-verification', rateLimit({ windowMs: 10*60*1000, max: 3,  message: { error: 'Too many resend requests — wait a few minutes' } }));
app.use('/api/auth/forgot-password',     rateLimit({ windowMs: 10*60*1000, max: 3,  message: { error: 'Too many requests — wait a few minutes' } }));
app.use('/api/auth/reset-password',      rateLimit({ windowMs: 15*60*1000, max: 15, message: { error: 'Too many attempts — request a new code' } }));
app.use('/upload',            rateLimit({ windowMs: 60*1000,    max: 30,  message: { error: 'Upload rate limit exceeded' } }));
app.use('/api/',              rateLimit({ windowMs: 60*1000,    max: 300, message: { error: 'Rate limit exceeded' } }));

// Resolves req.user from a session/API-key-less cookie when present, without
// blocking the request if it's absent or invalid. Needed so the IP-ban check
// below can exempt logged-in staff and never lock an admin out of their own site.
app.use(optionalAuth);

// ── IP bans — blocks all traffic from a banned IP/network ──────────────────────
app.use((req, res, next) => {
  // Staff are always exempt once authenticated, so an accidental or overlapping
  // ban (shared NAT, dynamic IP) can never permanently lock out an admin.
  if (req.user && ['admin', 'mod'].includes(req.user.role)) return next();

  const ip = getClientIp(req);
  if (!ipBans.isBanned(ip)) return next();

  // Auth/admin endpoints stay reachable (except registration) so a banned
  // network can still log in with valid staff credentials to lift the ban —
  // but registration is where account-farming abuse actually happens, so it's
  // never bypassed here.
  const bypass = (req.path.startsWith('/api/auth') && req.path !== '/api/auth/register') ||
                 req.path.startsWith('/api/admin') ||
                 req.path.startsWith('/public');
  if (bypass) return next();

  if (req.path.startsWith('/api/')) return res.status(403).json({ error: 'Your network has been banned.' });
  return res.status(403).send(`<!DOCTYPE html><html><head><title>Banned — px.host</title>
  <style>*{box-sizing:border-box;margin:0;padding:0}body{background:#0a0a0b;color:#f0f0f2;font-family:system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;gap:16px;text-align:center;padding:24px}
  .icon{font-size:56px}.title{font-size:28px;font-weight:700}.sub{color:#9898a6;max-width:400px;line-height:1.6}</style></head>
  <body><div class="icon">⛔</div><div class="title">Access Denied</div><p class="sub">This network has been banned from px.host.</p></body></html>`);
});

// ── Maintenance mode — checked dynamically per request ─────────────────────────
app.use((req, res, next) => {
  // Re-read from DB each time so toggling takes effect immediately
  const maintenance = settings.get('maintenance');
  if (maintenance !== 'true') return next();
  // Always let admins through: API auth + admin endpoints + static assets
  const bypass = req.path.startsWith('/api/auth') ||
                 req.path.startsWith('/api/admin') ||
                 req.path.startsWith('/public') ||
                 req.path.startsWith('/uploads');
  if (bypass) return next();
  return res.status(503).send(`<!DOCTYPE html><html><head><title>Maintenance — px.host</title>
  <style>*{box-sizing:border-box;margin:0;padding:0}body{background:#0a0a0b;color:#f0f0f2;font-family:system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;gap:16px;text-align:center;padding:24px}
  .icon{font-size:56px}.title{font-size:28px;font-weight:700}.sub{color:#9898a6;max-width:400px;line-height:1.6}.badge{background:rgba(108,108,255,0.15);color:#6c6cff;padding:4px 14px;border-radius:20px;font-size:13px;font-weight:500}</style></head>
  <body><div class="icon">⚙</div><div class="title">Under Maintenance</div><div class="badge">Back soon</div><p class="sub">px.host is undergoing scheduled maintenance. We'll be back shortly.</p></body></html>`);
});

// ── Unverified accounts — blocked from everything except verifying/logging out ─
// Applies to both cookie-session and API-key (ShareX/CLI) requests, since
// "unverified" should mean the account can't do anything anywhere, not just
// in the dashboard. Only a short allowlist stays reachable so a legitimate
// account can still confirm its email or bail out.
const UNVERIFIED_BYPASS_PATHS = new Set([
  '/api/auth/me',
  '/api/auth/logout',
  '/api/auth/verify-email',
  '/api/auth/resend-verification',
]);
app.use((req, res, next) => {
  let user = req.user; // set by optionalAuth above, from a session cookie/Bearer token
  if (!user) {
    const apiKey = req.headers['x-api-key'];
    if (apiKey) user = users.getByApiKey(apiKey);
  }
  if (!user || user.verified) return next();

  const required = settings.get('require_email_verification') !== 'false';
  if (!required) return next();

  if (UNVERIFIED_BYPASS_PATHS.has(req.path) || !req.path.startsWith('/api/')) return next();
  res.status(403).json({ error: 'Please verify your email before using the site — check Settings to resend the code.' });
});

// ── Public landing page API (unauthenticated stats) ────────────────────────────
app.get('/api/public/stats', (req, res) => {
  res.json({
    users:   users.count(),
    files:   files.totalCount(),
    size:    files.totalSize(),
    urls:    shortUrls.totalCount(),
    // The dashboard needs this to know whether an unverified account should
    // be locked out client-side too — there's no other unauthenticated-safe
    // way for it to read site settings.
    require_email_verification: settings.get('require_email_verification') !== 'false',
  });
});

// ── Static assets ──────────────────────────────────────────────────────────────
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), { maxAge: '1y' }));
app.use('/public',  express.static(path.join(__dirname, 'public')));

// ── Routes ─────────────────────────────────────────────────────────────────────
app.use(authRoutes);
app.use(fileRoutes);
app.use(urlRoutes);
app.use(adminRoutes);
app.use(albumRoutes);
app.use(profileRoutes);

// ── Landing page ───────────────────────────────────────────────────────────────
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'views', 'landing.html')));

// ── Dashboard SPA ──────────────────────────────────────────────────────────────
app.get('/dashboard', (req, res) => res.sendFile(path.join(__dirname, 'views', 'dashboard.html')));

// ── API docs ───────────────────────────────────────────────────────────────────
app.get('/docs', (req, res) => res.sendFile(path.join(__dirname, 'views', 'docs.html')));

// ── 404 ────────────────────────────────────────────────────────────────────────
app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not found' });
  res.status(404).send(`<!DOCTYPE html><html><head><title>404</title>
  <style>body{background:#0a0a0b;color:#f0f0f2;font-family:system-ui;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;gap:8px}
  h1{font-size:80px;color:#6c6cff;margin:0}p{color:#9898a6}a{color:#6c6cff;text-decoration:none}</style></head>
  <body><h1>404</h1><p>Nothing here.</p><a href="/">← px.host</a></body></html>`);
});

// ── Error handler ──────────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err);
  if (req.path.startsWith('/api/')) return res.status(500).json({ error: 'Internal server error' });
  res.status(500).send('Internal server error');
});

// ── Trash purge job ────────────────────────────────────────────────────────────
// Trashed files are unlinked from disk (and their DB row dropped) once they've
// sat past the configured retention window. Runs at boot and then hourly.
function purgeExpiredTrash() {
  const retentionDays = parseInt(settings.get('trash_retention_days') || '30');
  const expired = files.listExpiredTrash(retentionDays);
  for (const f of expired) {
    deleteFile(f.filename);
    files.hardDelete(f.id);
  }
  if (expired.length) console.log(`  🗑  Purged ${expired.length} trashed file(s) past the ${retentionDays}-day retention window.`);
}

// ── Boot ───────────────────────────────────────────────────────────────────────
getDb().then(() => {
  app.listen(PORT, () => {
    console.log(`\n  ⬡  px.host running on http://localhost:${PORT}`);
    console.log(`  📁 Uploads: ${path.join(__dirname, 'uploads')}`);
    console.log(`  🗄  Database: ${path.join(__dirname, 'data', 'pxhost.db')}`);
    console.log(`\n  First user to register becomes admin.\n`);
  });
  purgeExpiredTrash();
  setInterval(purgeExpiredTrash, 60 * 60 * 1000);
}).catch(err => { console.error('DB init failed:', err); process.exit(1); });
