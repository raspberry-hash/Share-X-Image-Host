const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const DB_PATH = path.join(__dirname, '..', 'data', 'pxhost.db');

let db = null;
let SQL = null;
let saveTimer = null;

function persist() {
  if (!db) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const data = db.export();
    fs.writeFileSync(DB_PATH, Buffer.from(data));
  }, 300);
}

async function getDb() {
  if (db) return db;
  SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const buf = fs.readFileSync(DB_PATH);
    db = new SQL.Database(buf);
  } else {
    db = new SQL.Database();
  }
  initSchema();
  migrate();
  persist();
  return db;
}

// One-time cleanup for databases created before the paid-tier system was removed.
// Safe to run on every boot: each statement is wrapped so a no-op (column/table
// already gone, or never existed) doesn't crash startup.
function migrate() {
  try { db.run('ALTER TABLE users DROP COLUMN plan'); } catch {}
  try { db.run('DROP TABLE IF EXISTS plans'); } catch {}
  try {
    const row = get('SELECT value FROM settings WHERE key = ?', ['storage_free']);
    if (row) db.run(`INSERT OR IGNORE INTO settings (key,value,updated_at) VALUES ('default_storage_limit', ?, datetime('now'))`, [row.value]);
  } catch {}
  try { db.run(`DELETE FROM settings WHERE key IN ('registration_open','invite_only','storage_free','storage_pro','restrict_multi_account')`); } catch {}

  // Columns added after initial release — ALTER TABLE ADD COLUMN is a no-op-safe
  // way to bring pre-existing databases up to date (CREATE TABLE IF NOT EXISTS
  // only helps brand-new installs).
  try { db.run(`ALTER TABLE users ADD COLUMN totp_secret TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN profile_public INTEGER NOT NULL DEFAULT 1`); } catch {}
  try { db.run(`ALTER TABLE files ADD COLUMN album_id TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN registration_ip TEXT`); } catch {}
  try { db.run(`ALTER TABLE analytics ADD COLUMN detail TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN verification_code TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN verification_expires TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN verification_attempts INTEGER NOT NULL DEFAULT 0`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_enabled INTEGER NOT NULL DEFAULT 0`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_title TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_description TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_color TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_site_name TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_footer_text TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_author_url TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_author_icon TEXT`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_show_timestamp INTEGER NOT NULL DEFAULT 1`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_image_style TEXT NOT NULL DEFAULT 'thumbnail'`); } catch {}
  try { db.run(`ALTER TABLE users ADD COLUMN embed_random_color INTEGER NOT NULL DEFAULT 0`); } catch {}
}

function initSchema() {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      api_key TEXT UNIQUE NOT NULL,
      storage_used INTEGER NOT NULL DEFAULT 0,
      storage_limit INTEGER NOT NULL DEFAULT 5368709120,
      domain TEXT,
      invite_code TEXT,
      invited_by TEXT,
      verified INTEGER NOT NULL DEFAULT 0,
      banned INTEGER NOT NULL DEFAULT 0,
      ban_reason TEXT,
      totp_secret TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      profile_public INTEGER NOT NULL DEFAULT 1,
      registration_ip TEXT,
      verification_code TEXT,
      verification_expires TEXT,
      verification_attempts INTEGER NOT NULL DEFAULT 0,
      embed_enabled INTEGER NOT NULL DEFAULT 0,
      embed_title TEXT,
      embed_description TEXT,
      embed_color TEXT,
      embed_site_name TEXT,
      embed_footer_text TEXT,
      embed_author_url TEXT,
      embed_author_icon TEXT,
      embed_show_timestamp INTEGER NOT NULL DEFAULT 1,
      embed_image_style TEXT NOT NULL DEFAULT 'thumbnail',
      embed_random_color INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_seen TEXT
    );

    CREATE TABLE IF NOT EXISTS invites (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      created_by TEXT NOT NULL,
      used_by TEXT,
      used_at TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(created_by) REFERENCES users(id),
      FOREIGN KEY(used_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      filename TEXT NOT NULL,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      uploader_id TEXT NOT NULL,
      views INTEGER NOT NULL DEFAULT 0,
      downloads INTEGER NOT NULL DEFAULT 0,
      password_hash TEXT,
      expires_at TEXT,
      is_private INTEGER NOT NULL DEFAULT 0,
      is_deleted INTEGER NOT NULL DEFAULT 0,
      album_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      deleted_at TEXT,
      FOREIGN KEY(uploader_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS albums (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      is_private INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(owner_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS short_urls (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      destination TEXT NOT NULL,
      creator_id TEXT NOT NULL,
      clicks INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(creator_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS analytics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_id TEXT,
      url_id TEXT,
      user_id TEXT,
      event TEXT NOT NULL,
      ip TEXT,
      user_agent TEXT,
      referer TEXT,
      country TEXT,
      detail TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS ip_bans (
      ip TEXT PRIMARY KEY,
      reason TEXT,
      banned_by TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(banned_by) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token TEXT UNIQUE NOT NULL,
      ip TEXT,
      user_agent TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      expires_at TEXT NOT NULL,
      FOREIGN KEY(user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS password_resets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      code TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(user_id) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS admin_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id TEXT,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      detail TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY(actor_id) REFERENCES users(id)
    );

    CREATE INDEX IF NOT EXISTS idx_files_uploader ON files(uploader_id);
    CREATE INDEX IF NOT EXISTS idx_files_slug ON files(slug);
    CREATE INDEX IF NOT EXISTS idx_files_album ON files(album_id);
    CREATE INDEX IF NOT EXISTS idx_albums_owner ON albums(owner_id);
    CREATE INDEX IF NOT EXISTS idx_albums_slug ON albums(slug);
    CREATE INDEX IF NOT EXISTS idx_analytics_file ON analytics(file_id);
    CREATE INDEX IF NOT EXISTS idx_analytics_created ON analytics(created_at);
    CREATE INDEX IF NOT EXISTS idx_analytics_ip ON analytics(ip);
    CREATE INDEX IF NOT EXISTS idx_invites_code ON invites(code);
    CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token);
    CREATE INDEX IF NOT EXISTS idx_users_invited_by ON users(invited_by);
    CREATE INDEX IF NOT EXISTS idx_users_registration_ip ON users(registration_ip);
    CREATE INDEX IF NOT EXISTS idx_password_resets_user ON password_resets(user_id);
    CREATE INDEX IF NOT EXISTS idx_audit_log_created ON admin_audit_log(created_at);
  `);

  // Settings
  const defaults = [
    ['site_name',             'px.host'],
    ['max_file_size',         '104857600'],
    ['allowed_types',         '*'],
    ['default_storage_limit', '5368709120'],
    ['maintenance',           'false'],
    ['discord_webhook_url',   ''],
    ['referral_bonus_bytes',  '1073741824'],
    ['trash_retention_days',  '30'],
    ['require_email_verification','true'],
    ['virus_scan_enabled',    'false'],
    ['virus_scan_required',   'false'],
    ['clamav_host',           '127.0.0.1'],
    ['clamav_port',           '3310'],
  ];
  for (const [k, v] of defaults)
    db.run(`INSERT OR IGNORE INTO settings VALUES (?, ?, datetime('now'))`, [k, v]);
}

function query(sql, params = []) {
  const stmt = db.prepare(sql);
  const results = [];
  stmt.bind(params);
  while (stmt.step()) results.push(stmt.getAsObject());
  stmt.free();
  return results;
}
function get(sql, params = []) { return query(sql, params)[0] || null; }
function run(sql, params = []) { db.run(sql, params); persist(); return db.getRowsModified(); }

// ── Users ──────────────────────────────────────────────────────────────────────
const users = {
  create(data) {
    run(
      `INSERT INTO users (id,username,email,password_hash,role,api_key,storage_limit,invite_code,invited_by,verified,registration_ip)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      [data.id,data.username,data.email,data.password_hash,data.role||'user',
       data.api_key,data.storage_limit||5368709120,
       data.invite_code,data.invited_by||null,data.verified?1:0,data.registration_ip||null]
    );
    return users.getById(data.id);
  },
  getById:     (id) => get('SELECT * FROM users WHERE id = ?', [id]),
  getByUsername:(u) => get('SELECT * FROM users WHERE username = ? COLLATE NOCASE', [u]),
  getByEmail:  (e)  => get('SELECT * FROM users WHERE email = ? COLLATE NOCASE', [e]),
  getByApiKey: (k)  => get('SELECT * FROM users WHERE api_key = ?', [k]),
  list:  (limit=100, offset=0) => query('SELECT * FROM users ORDER BY created_at DESC LIMIT ? OFFSET ?', [limit,offset]),
  count: () => get('SELECT COUNT(*) as n FROM users').n,
  update(id, fields) {
    const keys = Object.keys(fields), vals = Object.values(fields);
    run(`UPDATE users SET ${keys.map(k=>`${k} = ?`).join(', ')} WHERE id = ?`, [...vals, id]);
  },
  addStorage:  (id,b) => run('UPDATE users SET storage_used = storage_used + ? WHERE id = ?', [b,id]),
  freeStorage: (id,b) => run('UPDATE users SET storage_used = MAX(0,storage_used - ?) WHERE id = ?', [b,id]),
  addStorageLimit: (id,b) => run('UPDATE users SET storage_limit = storage_limit + ? WHERE id = ?', [b,id]),
  search: (q) => query('SELECT * FROM users WHERE username LIKE ? OR email LIKE ? LIMIT 50', [`%${q}%`,`%${q}%`]),
  // Multi-account detection: who else already registered from this IP?
  getByRegistrationIp: (ip) => ip ? get('SELECT * FROM users WHERE registration_ip = ? ORDER BY created_at ASC LIMIT 1', [ip]) : null,
  listByRegistrationIp: (ip) => ip ? query('SELECT * FROM users WHERE registration_ip = ? ORDER BY created_at ASC', [ip]) : [],
  // IPs with more than one account registered from them, for admin review.
  accountsPerIp: () => query(`
    SELECT registration_ip as ip, COUNT(*) as n, GROUP_CONCAT(username) as usernames
    FROM users WHERE registration_ip IS NOT NULL AND registration_ip != ''
    GROUP BY registration_ip HAVING n > 1 ORDER BY n DESC`),
  // Invite tree: all users invited by a given user
  invitedBy: (id) => query(`
    SELECT u.*, i.code as invite_code_used, i.created_at as invite_created
    FROM users u
    LEFT JOIN invites i ON i.used_by = u.id AND i.created_by = ?
    WHERE u.invited_by = ?`, [id, id]),
  // Full invite tree as flat list with depth
  inviteTree() {
    const all = query('SELECT id, username, role, invited_by, created_at, banned FROM users ORDER BY created_at ASC');
    const byParent = {};
    for (const u of all) {
      const pid = u.invited_by || '__root__';
      if (!byParent[pid]) byParent[pid] = [];
      byParent[pid].push(u);
    }
    const result = [];
    function walk(parentId, depth) {
      for (const u of (byParent[parentId] || [])) {
        result.push({ ...u, depth });
        walk(u.id, depth + 1);
      }
    }
    walk('__root__', 0);
    return result;
  },
};

// ── Invites ────────────────────────────────────────────────────────────────────
const invites = {
  create(data) {
    run('INSERT INTO invites (id,code,created_by,expires_at) VALUES (?,?,?,?)',
      [data.id,data.code,data.created_by,data.expires_at||null]);
    return invites.getByCode(data.code);
  },
  getByCode: (code) => get('SELECT * FROM invites WHERE code = ?', [code]),
  getById:   (id)   => get('SELECT * FROM invites WHERE id = ?', [id]),
  listByUser:(uid)  => query(`
    SELECT i.*, u.username as used_by_name FROM invites i
    LEFT JOIN users u ON u.id = i.used_by
    WHERE i.created_by = ? ORDER BY i.created_at DESC`, [uid]),
  listAll: (limit=100, offset=0) => query(`
    SELECT i.*, cb.username as creator_name, ub.username as used_by_name
    FROM invites i
    LEFT JOIN users cb ON cb.id = i.created_by
    LEFT JOIN users ub ON ub.id = i.used_by
    ORDER BY i.created_at DESC LIMIT ? OFFSET ?`, [limit,offset]),
  use(code, userId) {
    run(`UPDATE invites SET used_by = ?, used_at = datetime('now') WHERE code = ?`, [userId,code]);
  },
  delete:      (id)  => run('DELETE FROM invites WHERE id = ?', [id]),
  countUnused: (uid) => get('SELECT COUNT(*) as n FROM invites WHERE created_by = ? AND used_by IS NULL', [uid]).n,
  // Ranks users by how many of their invites have actually been redeemed.
  leaderboard: (limit=20) => query(`
    SELECT u.id, u.username, u.role, COUNT(i.id) as invites_used
    FROM invites i JOIN users u ON u.id = i.created_by
    WHERE i.used_by IS NOT NULL
    GROUP BY i.created_by ORDER BY invites_used DESC LIMIT ?`, [limit]),
};

// ── Files ──────────────────────────────────────────────────────────────────────
const files = {
  create(data) {
    run(`INSERT INTO files (id,slug,filename,original_name,mime_type,size,uploader_id,password_hash,expires_at,is_private)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [data.id,data.slug,data.filename,data.original_name,data.mime_type,data.size,
       data.uploader_id,data.password_hash||null,data.expires_at||null,data.is_private?1:0]);
    return files.getBySlug(data.slug);
  },
  getById:   (id)   => get('SELECT * FROM files WHERE id = ? AND is_deleted = 0', [id]),
  getBySlug: (slug) => get('SELECT * FROM files WHERE slug = ? AND is_deleted = 0', [slug]),
  getByIdAny:(id)   => get('SELECT * FROM files WHERE id = ?', [id]),
  listByUser:(uid,limit=50,offset=0) => query(
    'SELECT * FROM files WHERE uploader_id = ? AND is_deleted = 0 ORDER BY created_at DESC LIMIT ? OFFSET ?',
    [uid,limit,offset]),
  countByUser:(uid) => get('SELECT COUNT(*) as n FROM files WHERE uploader_id = ? AND is_deleted = 0', [uid]).n,
  listPublicByUser:(uid,limit=100) => query(
    'SELECT * FROM files WHERE uploader_id = ? AND is_deleted = 0 AND is_private = 0 ORDER BY created_at DESC LIMIT ?',
    [uid,limit]),
  list: (limit=100, offset=0) => query(`
    SELECT f.*, u.username FROM files f JOIN users u ON u.id = f.uploader_id
    WHERE f.is_deleted = 0 ORDER BY f.created_at DESC LIMIT ? OFFSET ?`, [limit,offset]),
  totalCount: () => get('SELECT COUNT(*) as n FROM files WHERE is_deleted = 0').n,
  totalSize:  () => get('SELECT COALESCE(SUM(size),0) as n FROM files WHERE is_deleted = 0').n,
  incrementViews:    (id) => run('UPDATE files SET views = views + 1 WHERE id = ?', [id]),
  incrementDownloads:(id) => run('UPDATE files SET downloads = downloads + 1 WHERE id = ?', [id]),
  delete: (id) => run(`UPDATE files SET is_deleted = 1, deleted_at = datetime('now') WHERE id = ?`, [id]),
  search: (q, uid) => {
    const where = uid ? 'AND f.uploader_id = ?' : '';
    const params = uid ? [`%${q}%`,`%${q}%`,uid] : [`%${q}%`,`%${q}%`];
    return query(`SELECT f.*, u.username FROM files f JOIN users u ON u.id = f.uploader_id
                  WHERE (f.original_name LIKE ? OR f.slug LIKE ?) ${where} AND f.is_deleted = 0 LIMIT 50`, params);
  },
  // ── Trash ──
  listTrashByUser: (uid) => query(
    `SELECT * FROM files WHERE uploader_id = ? AND is_deleted = 1 ORDER BY deleted_at DESC`, [uid]),
  restore: (id) => run(`UPDATE files SET is_deleted = 0, deleted_at = NULL WHERE id = ?`, [id]),
  hardDelete: (id) => run('DELETE FROM files WHERE id = ?', [id]),
  listExpiredTrash: (retentionDays) => query(
    `SELECT * FROM files WHERE is_deleted = 1 AND deleted_at < datetime('now', ?)`, [`-${retentionDays} days`]),
  // ── Albums ──
  setAlbum: (id, albumId) => run('UPDATE files SET album_id = ? WHERE id = ?', [albumId, id]),
  listByAlbum: (albumId) => query('SELECT * FROM files WHERE album_id = ? AND is_deleted = 0 ORDER BY created_at DESC', [albumId]),
  countByAlbum: (albumId) => get('SELECT COUNT(*) as n FROM files WHERE album_id = ? AND is_deleted = 0', [albumId]).n,
  clearAlbum: (albumId) => run('UPDATE files SET album_id = NULL WHERE album_id = ?', [albumId]),
};

// ── Albums ─────────────────────────────────────────────────────────────────────
const albums = {
  create(data) {
    run('INSERT INTO albums (id,slug,name,owner_id,is_private) VALUES (?,?,?,?,?)',
      [data.id, data.slug, data.name, data.owner_id, data.is_private ? 1 : 0]);
    return albums.getById(data.id);
  },
  getById:   (id)   => get('SELECT * FROM albums WHERE id = ?', [id]),
  getBySlug: (slug) => get('SELECT * FROM albums WHERE slug = ?', [slug]),
  listByOwner: (uid) => query('SELECT * FROM albums WHERE owner_id = ? ORDER BY created_at DESC', [uid]),
  update(id, fields) {
    const keys = Object.keys(fields), vals = Object.values(fields);
    run(`UPDATE albums SET ${keys.map(k=>`${k} = ?`).join(', ')} WHERE id = ?`, [...vals, id]);
  },
  delete: (id) => run('DELETE FROM albums WHERE id = ?', [id]),
};

// ── Short URLs ─────────────────────────────────────────────────────────────────
const shortUrls = {
  create(data) {
    run('INSERT INTO short_urls (id,slug,destination,creator_id,expires_at) VALUES (?,?,?,?,?)',
      [data.id,data.slug,data.destination,data.creator_id,data.expires_at||null]);
    return shortUrls.getBySlug(data.slug);
  },
  getBySlug: (slug) => get('SELECT * FROM short_urls WHERE slug = ?', [slug]),
  listByUser:(uid,limit=50,offset=0) =>
    query('SELECT * FROM short_urls WHERE creator_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?', [uid,limit,offset]),
  incrementClicks:(id) => run('UPDATE short_urls SET clicks = clicks + 1 WHERE id = ?', [id]),
  delete:     (id) => run('DELETE FROM short_urls WHERE id = ?', [id]),
  totalCount: ()   => get('SELECT COUNT(*) as n FROM short_urls').n,
};

// ── Analytics ─────────────────────────────────────────────────────────────────
const analytics = {
  record(data) {
    run('INSERT INTO analytics (file_id,url_id,user_id,event,ip,user_agent,referer,country,detail) VALUES (?,?,?,?,?,?,?,?,?)',
      [data.file_id||null,data.url_id||null,data.user_id||null,
       data.event,data.ip||null,data.user_agent||null,data.referer||null,data.country||null,data.detail||null]);
  },
  // Registration/login activity for the admin IP Logs view.
  ipLog: (limit=100) => query(`
    SELECT a.created_at, a.event, a.ip, a.user_agent, a.detail, u.username
    FROM analytics a LEFT JOIN users u ON u.id = a.user_id
    WHERE a.event IN ('register','login','login_failed','register_blocked')
    ORDER BY a.created_at DESC LIMIT ?`, [limit]),
  viewsByDay:   (days=7)  => query(`SELECT date(created_at) as day, COUNT(*) as views FROM analytics WHERE event='view' AND created_at >= datetime('now','-${days} days') GROUP BY day ORDER BY day ASC`),
  uploadsByDay: (days=7)  => query(`SELECT date(created_at) as day, COUNT(*) as uploads FROM analytics WHERE event='upload' AND created_at >= datetime('now','-${days} days') GROUP BY day ORDER BY day ASC`),
  topFiles:     (limit=10)=> query(`SELECT f.slug, f.original_name, COUNT(*) as views FROM analytics a JOIN files f ON f.id = a.file_id WHERE a.event='view' AND a.created_at >= datetime('now','-30 days') GROUP BY a.file_id ORDER BY views DESC LIMIT ?`, [limit]),
  totalToday:   ()        => get(`SELECT COUNT(*) as n FROM analytics WHERE date(created_at) = date('now')`).n,
  totalAllTime: ()        => get('SELECT COUNT(*) as n FROM analytics').n,
  recentUploads:(limit=10)=> query(`SELECT a.created_at, u.username, f.original_name, f.slug FROM analytics a JOIN files f ON f.id = a.file_id JOIN users u ON u.id = a.user_id WHERE a.event='upload' ORDER BY a.created_at DESC LIMIT ?`, [limit]),
};

// ── Settings ──────────────────────────────────────────────────────────────────
const settings = {
  get:    (key)       => { const r = get('SELECT value FROM settings WHERE key = ?', [key]); return r ? r.value : null; },
  set:    (key, val)  => run(`INSERT OR REPLACE INTO settings (key,value,updated_at) VALUES (?,?,datetime('now'))`, [key, String(val)]),
  getAll: ()          => Object.fromEntries(query('SELECT * FROM settings').map(r => [r.key, r.value])),
};

// ── IP bans ────────────────────────────────────────────────────────────────────
const ipBans = {
  ban(ip, reason, bannedBy) {
    run(`INSERT OR REPLACE INTO ip_bans (ip,reason,banned_by,created_at) VALUES (?,?,?,datetime('now'))`,
      [ip, reason || null, bannedBy || null]);
  },
  unban: (ip) => run('DELETE FROM ip_bans WHERE ip = ?', [ip]),
  isBanned: (ip) => !!get('SELECT ip FROM ip_bans WHERE ip = ?', [ip]),
  list: () => query(`
    SELECT b.*, u.username as banned_by_name FROM ip_bans b
    LEFT JOIN users u ON u.id = b.banned_by ORDER BY b.created_at DESC`),
};

// ── Sessions ──────────────────────────────────────────────────────────────────
const sessions = {
  create(data) {
    run(`INSERT INTO sessions (id,user_id,token,ip,user_agent,expires_at) VALUES (?,?,?,?,?,?)`,
      [data.id,data.user_id,data.token,data.ip||null,data.user_agent||null,data.expires_at]);
  },
  getByToken: (token) => get(`SELECT * FROM sessions WHERE token = ? AND expires_at > datetime('now')`, [token]),
  delete:     (token) => run('DELETE FROM sessions WHERE token = ?', [token]),
  cleanup:    ()      => run(`DELETE FROM sessions WHERE expires_at < datetime('now')`),
  // For the "active sessions" settings page — one row per logged-in device.
  listByUser: (userId) => query(`SELECT * FROM sessions WHERE user_id = ? AND expires_at > datetime('now') ORDER BY created_at DESC`, [userId]),
  deleteById: (id, userId) => run('DELETE FROM sessions WHERE id = ? AND user_id = ?', [id, userId]),
  // Used after a password change/reset — kills every other device's session
  // (attacker included, if that's what triggered the change) while leaving
  // the session that just authenticated the change untouched.
  deleteAllExceptToken: (userId, token) => run('DELETE FROM sessions WHERE user_id = ? AND token != ?', [userId, token]),
};

// ── Password resets ───────────────────────────────────────────────────────────
const passwordResets = {
  create(data) {
    run('INSERT INTO password_resets (id,user_id,code,expires_at) VALUES (?,?,?,?)',
      [data.id, data.user_id, data.code, data.expires_at]);
  },
  getLatestForUser: (userId) => get(`SELECT * FROM password_resets WHERE user_id = ? ORDER BY created_at DESC LIMIT 1`, [userId]),
  incrementAttempts: (id) => run('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?', [id]),
  deleteForUser: (userId) => run('DELETE FROM password_resets WHERE user_id = ?', [userId]),
  cleanup: () => run(`DELETE FROM password_resets WHERE expires_at < datetime('now')`),
};

// ── Admin audit log ───────────────────────────────────────────────────────────
const auditLog = {
  record(data) {
    run('INSERT INTO admin_audit_log (actor_id,action,target_type,target_id,detail) VALUES (?,?,?,?,?)',
      [data.actor_id||null, data.action, data.target_type||null, data.target_id||null, data.detail||null]);
  },
  list: (limit=100, offset=0) => query(`
    SELECT a.*, u.username as actor_name
    FROM admin_audit_log a LEFT JOIN users u ON u.id = a.actor_id
    ORDER BY a.created_at DESC LIMIT ? OFFSET ?`, [limit, offset]),
  totalCount: () => get('SELECT COUNT(*) as n FROM admin_audit_log').n,
};

module.exports = { getDb, query, get, run, users, invites, files, albums, shortUrls, analytics, settings, sessions, ipBans, passwordResets, auditLog, persist };
