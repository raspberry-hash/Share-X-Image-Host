const express = require('express');
const { v4: uuidv4 } = require('uuid');
const router = express.Router();

const { users, files, invites, shortUrls, analytics, settings, ipBans, auditLog } = require('./db');
const { requireAuth, requireRole } = require('./auth');
const { generateInviteCode, formatBytes, deleteFile, notifyDiscord } = require('./utils');

const isStaff = [requireAuth, requireRole('admin', 'mod')];
const isAdmin = [requireAuth, requireRole('admin')];

// Strips fields staff should never see, even about other users — a 2FA secret
// or pending verification code would let an admin silently impersonate/bypass
// someone's account instead of just moderating it.
function safeAdminUser(u) {
  const { password_hash, totp_secret, verification_code, ...safe } = u;
  return safe;
}

// ── GET /api/admin/stats ───────────────────────────────────────────────────────
router.get('/api/admin/stats', ...isStaff, (req, res) => {
  res.json({
    stats: {
      totalUsers:    users.count(),
      totalFiles:    files.totalCount(),
      totalSize:     files.totalSize(),
      formattedSize: formatBytes(files.totalSize()),
      totalUrls:     shortUrls.totalCount(),
      viewsToday:    analytics.totalToday(),
      viewsAll:      analytics.totalAllTime(),
    },
    charts: {
      viewsByDay:   analytics.viewsByDay(14),
      uploadsByDay: analytics.uploadsByDay(14),
    },
    topFiles:       analytics.topFiles(10),
    recentActivity: analytics.recentUploads(10),
    settings:       settings.getAll(),
  });
});

// ── GET /api/admin/users ───────────────────────────────────────────────────────
router.get('/api/admin/users', ...isStaff, (req, res) => {
  const page   = Math.max(1, parseInt(req.query.page) || 1);
  const limit  = Math.min(100, parseInt(req.query.limit) || 25);
  const offset = (page - 1) * limit;
  const search = req.query.q || '';

  const list  = search ? users.search(search) : users.list(limit, offset);
  const total = users.count();

  res.json({
    users: list.map(u => {
      const safe = safeAdminUser(u);
      return { ...safe, storage_used_fmt: formatBytes(safe.storage_used), storage_limit_fmt: formatBytes(safe.storage_limit) };
    }),
    total, page, pages: Math.ceil(total / limit),
  });
});

// ── GET /api/admin/users/:id ───────────────────────────────────────────────────
router.get('/api/admin/users/:id', ...isStaff, (req, res) => {
  const user = users.getById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ user: safeAdminUser(user), files: files.listByUser(user.id, 10, 0), invites: invites.listByUser(user.id) });
});

// ── PATCH /api/admin/users/:id ─────────────────────────────────────────────────
router.patch('/api/admin/users/:id', ...isAdmin, (req, res) => {
  const user = users.getById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (user.id === req.user.id && req.body.role && req.body.role !== 'admin')
    return res.status(400).json({ error: 'Cannot change your own role' });

  const allowed = ['role', 'verified', 'storage_limit', 'domain'];
  const updates = {};
  for (const key of allowed) if (req.body[key] !== undefined) updates[key] = req.body[key];

  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
  users.update(user.id, updates);
  auditLog.record({ actor_id: req.user.id, action: 'user_update', target_type: 'user', target_id: user.id, detail: `${user.username}: ${JSON.stringify(updates)}` });
  res.json({ user: safeAdminUser(users.getById(user.id)) });
});

// ── POST /api/admin/users/:id/ban ──────────────────────────────────────────────
router.post('/api/admin/users/:id/ban', ...isAdmin, (req, res) => {
  const user = users.getById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (user.id === req.user.id) return res.status(400).json({ error: 'Cannot ban yourself' });
  if (user.role === 'admin') return res.status(400).json({ error: 'Cannot ban an admin' });
  users.update(user.id, { banned: 1, ban_reason: req.body.reason || null });

  let ipBanned = false;
  if (req.body.ban_ip && user.registration_ip) {
    ipBans.ban(user.registration_ip, req.body.reason || `Banned alongside ${user.username}`, req.user.id);
    ipBanned = true;
  }
  auditLog.record({ actor_id: req.user.id, action: 'user_ban', target_type: 'user', target_id: user.id, detail: `${user.username}${req.body.reason ? ': ' + req.body.reason : ''}${ipBanned ? ' (+IP ban)' : ''}` });
  res.json({ success: true, ip_banned: ipBanned });
});

// ── POST /api/admin/users/:id/unban ───────────────────────────────────────────
router.post('/api/admin/users/:id/unban', ...isAdmin, (req, res) => {
  const user = users.getById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  users.update(user.id, { banned: 0, ban_reason: null });
  auditLog.record({ actor_id: req.user.id, action: 'user_unban', target_type: 'user', target_id: user.id, detail: user.username });
  res.json({ success: true });
});

// ── DELETE /api/admin/users/:id ────────────────────────────────────────────────
router.delete('/api/admin/users/:id', ...isAdmin, (req, res) => {
  const user = users.getById(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  if (user.id === req.user.id) return res.status(400).json({ error: 'Cannot delete yourself' });
  const userFiles = files.listByUser(user.id, 9999, 0);
  for (const f of userFiles) { deleteFile(f.filename); files.delete(f.id); }
  const { run } = require('./db');
  run('DELETE FROM sessions WHERE user_id = ?', [user.id]);
  run('DELETE FROM users WHERE id = ?', [user.id]);
  auditLog.record({ actor_id: req.user.id, action: 'user_delete', target_type: 'user', target_id: user.id, detail: `${user.username} (${userFiles.length} file(s) removed)` });
  res.json({ success: true });
});

// ── GET /api/admin/files ───────────────────────────────────────────────────────
router.get('/api/admin/files', ...isStaff, (req, res) => {
  const page   = Math.max(1, parseInt(req.query.page) || 1);
  const limit  = Math.min(100, parseInt(req.query.limit) || 25);
  const offset = (page - 1) * limit;
  const list   = req.query.q ? files.search(req.query.q) : files.list(limit, offset);
  res.json({
    files: list.map(f => ({ ...f, size_fmt: formatBytes(f.size) })),
    total: files.totalCount(),
    page,
    pages: Math.ceil(files.totalCount() / limit),
  });
});

// ── DELETE /api/admin/files/:id ────────────────────────────────────────────────
router.delete('/api/admin/files/:id', ...isStaff, (req, res) => {
  const file = files.getById(req.params.id);
  if (!file) return res.status(404).json({ error: 'File not found' });
  deleteFile(file.filename);
  files.delete(file.id);
  users.freeStorage(file.uploader_id, file.size);
  auditLog.record({ actor_id: req.user.id, action: 'file_delete', target_type: 'file', target_id: file.id, detail: file.original_name });
  res.json({ success: true });
});

// ── GET /api/admin/invites ─────────────────────────────────────────────────────
router.get('/api/admin/invites', ...isStaff, (req, res) => {
  const page   = Math.max(1, parseInt(req.query.page) || 1);
  const limit  = 50;
  const offset = (page - 1) * limit;
  res.json({ invites: invites.listAll(limit, offset) });
});

// ── GET /api/admin/invite-tree ─────────────────────────────────────────────────
// Admins only — this exposes the full who-invited-who graph for every user.
router.get('/api/admin/invite-tree', ...isAdmin, (req, res) => {
  res.json({ tree: users.inviteTree() });
});

// ── GET /api/admin/leaderboard ─────────────────────────────────────────────────
// Ranks users by redeemed invites, plus total network size (their whole
// downstream subtree) computed from the same invite-tree walk used for
// GET /api/admin/invite-tree.
router.get('/api/admin/leaderboard', ...isStaff, (req, res) => {
  const direct = invites.leaderboard(50);

  const tree = users.inviteTree();
  const networkSize = {};
  for (const node of tree) {
    let ancestor = node.invited_by;
    const seen = new Set();
    while (ancestor && !seen.has(ancestor)) {
      networkSize[ancestor] = (networkSize[ancestor] || 0) + 1;
      seen.add(ancestor);
      const parentNode = tree.find(n => n.id === ancestor);
      ancestor = parentNode ? parentNode.invited_by : null;
    }
  }

  res.json({
    leaderboard: direct.map(u => ({ ...u, network_size: networkSize[u.id] || 0 })),
  });
});

// ── POST /api/admin/invites ────────────────────────────────────────────────────
router.post('/api/admin/invites', ...isAdmin, (req, res) => {
  const count     = Math.min(50, parseInt(req.body.count) || 1);
  const expiresAt = req.body.expires_in_days
    ? new Date(Date.now() + parseInt(req.body.expires_in_days) * 86400000).toISOString()
    : null;
  const created = [];
  for (let i = 0; i < count; i++) {
    const code = generateInviteCode();
    created.push(invites.create({ id: uuidv4(), code, created_by: req.user.id, expires_at: expiresAt }));
  }
  res.json({ invites: created });
});

// ── GET /api/admin/settings ────────────────────────────────────────────────────
router.get('/api/admin/settings', ...isAdmin, (req, res) => {
  res.json({ settings: settings.getAll() });
});

// ── PATCH /api/admin/settings ──────────────────────────────────────────────────
router.patch('/api/admin/settings', ...isAdmin, (req, res) => {
  const allowed = ['site_name','max_file_size','allowed_types','default_storage_limit','maintenance','discord_webhook_url','referral_bonus_bytes','trash_retention_days','require_email_verification','virus_scan_enabled','virus_scan_required','clamav_host','clamav_port'];
  const changed = [];
  for (const key of allowed) if (req.body[key] !== undefined) { settings.set(key, String(req.body[key])); changed.push(key); }
  if (changed.length) auditLog.record({ actor_id: req.user.id, action: 'settings_update', detail: changed.join(', ') });
  res.json({ settings: settings.getAll() });
});

// ── POST /api/admin/settings/test-webhook ──────────────────────────────────────
router.post('/api/admin/settings/test-webhook', ...isAdmin, (req, res) => {
  if (!settings.get('discord_webhook_url')) return res.status(400).json({ error: 'No webhook URL configured' });
  notifyDiscord(`🔔 Test message from px.host — sent by **${req.user.username}**`);
  res.json({ success: true });
});

// ── IP bans ─────────────────────────────────────────────────────────────────────
// GET /api/admin/ip-bans — list banned IPs
router.get('/api/admin/ip-bans', ...isStaff, (req, res) => {
  res.json({ bans: ipBans.list() });
});

// POST /api/admin/ip-bans — manually ban an IP (not tied to a specific user)
router.post('/api/admin/ip-bans', ...isAdmin, (req, res) => {
  const ip = (req.body.ip || '').trim();
  if (!ip) return res.status(400).json({ error: 'IP address required' });
  ipBans.ban(ip, req.body.reason || null, req.user.id);
  auditLog.record({ actor_id: req.user.id, action: 'ip_ban', target_type: 'ip', target_id: ip, detail: req.body.reason || null });
  res.json({ success: true });
});

// DELETE /api/admin/ip-bans/:ip — lift a ban
router.delete('/api/admin/ip-bans/:ip', ...isAdmin, (req, res) => {
  ipBans.unban(req.params.ip);
  auditLog.record({ actor_id: req.user.id, action: 'ip_unban', target_type: 'ip', target_id: req.params.ip });
  res.json({ success: true });
});

// ── GET /api/admin/ip-logs ──────────────────────────────────────────────────────
// Recent registration/login activity, plus IPs with more than one account
// registered from them — the two views that actually help spot multi-accounting.
router.get('/api/admin/ip-logs', ...isStaff, (req, res) => {
  const limit = Math.min(500, parseInt(req.query.limit) || 200);
  res.json({
    log: analytics.ipLog(limit),
    duplicates: users.accountsPerIp(),
  });
});

// ── GET /api/admin/audit-log ────────────────────────────────────────────────────
// Admin-only (not staff) — this is oversight of what admins/mods have been
// doing (bans, deletes, settings, IP bans), so mods don't get to review it.
router.get('/api/admin/audit-log', ...isAdmin, (req, res) => {
  const page  = Math.max(1, parseInt(req.query.page) || 1);
  const limit = 50;
  const offset = (page - 1) * limit;
  res.json({ log: auditLog.list(limit, offset), total: auditLog.totalCount(), page, pages: Math.ceil(auditLog.totalCount() / limit) });
});

// ── GET /api/admin/analytics ───────────────────────────────────────────────────
router.get('/api/admin/analytics', ...isStaff, (req, res) => {
  const days = Math.min(90, parseInt(req.query.days) || 30);
  res.json({ viewsByDay: analytics.viewsByDay(days), uploadsByDay: analytics.uploadsByDay(days), topFiles: analytics.topFiles(20), days });
});

module.exports = router;
