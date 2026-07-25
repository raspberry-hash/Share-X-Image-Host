const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const router = express.Router();

const { files, analytics, settings, users, albums } = require('./db');
const { requireAuthOrKey, requireAuth, optionalAuth } = require('./auth');
const {
  randomSlug, getUploadPath, deleteFile, sanitizeFilename, getClientIp, isImage, notifyDiscord, formatBytes,
  escapeHtml, resolveEmbedColor, applyEmbedTemplate, buildUserEmbed,
} = require('./utils');
const { scanFile } = require('./virusScan');

// ── Multer storage ─────────────────────────────────────────────────────────────
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, '..', 'uploads');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    const slug = randomSlug(10);
    cb(null, slug + ext);
  },
});

function getUploadMiddleware() {
  const maxSize = parseInt(settings.get('max_file_size') || '104857600');
  return multer({
    storage,
    limits: { fileSize: maxSize },
    fileFilter: (req, file, cb) => {
      const allowed = settings.get('allowed_types') || '*';
      if (allowed === '*') return cb(null, true);
      const types = allowed.split(',').map(t => t.trim());
      const ok = types.some(t => {
        if (t.endsWith('/*')) return file.mimetype.startsWith(t.replace('/*', '/'));
        return file.mimetype === t;
      });
      if (ok) cb(null, true);
      else cb(new Error(`File type ${file.mimetype} not allowed`));
    },
  });
}

// ── POST /upload ───────────────────────────────────────────────────────────────
router.post('/upload', requireAuthOrKey, (req, res) => {
  const user = req.user;
  const storageLimit = user.storage_limit;
  const storageUsed = user.storage_used;

  const upload = getUploadMiddleware();
  upload.single('file')(req, res, async (err) => {
    if (err) {
      if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File too large' });
      return res.status(400).json({ error: err.message });
    }

    if (!req.file) return res.status(400).json({ error: 'No file provided' });

    const fileSize = req.file.size;
    if (storageUsed + fileSize > storageLimit) {
      fs.unlinkSync(req.file.path);
      return res.status(507).json({ error: 'Storage limit exceeded' });
    }

    if (settings.get('virus_scan_enabled') === 'true') {
      const result = await scanFile(req.file.path);
      if (result.infected) {
        fs.unlinkSync(req.file.path);
        return res.status(400).json({ error: `File rejected: malware detected (${result.viruses.join(', ') || 'unknown'})` });
      }
      if (!result.scanned && settings.get('virus_scan_required') === 'true') {
        fs.unlinkSync(req.file.path);
        return res.status(503).json({ error: 'Virus scanning is required but the scanner is currently unavailable — try again shortly' });
      }
    }

    const slug = randomSlug(8);
    const fileId = uuidv4();
    const isPrivate = req.body.private === 'true' || req.body.private === '1';
    const expiresAt = req.body.expires_at || null;
    const passwordRaw = req.body.password || null;

    let passwordHash = null;
    if (passwordRaw) {
      const bcrypt = require('bcrypt');
      passwordHash = bcrypt.hashSync(passwordRaw, 10);
    }

    const fileRecord = files.create({
      id: fileId,
      slug,
      filename: req.file.filename,
      original_name: sanitizeFilename(req.file.originalname),
      mime_type: req.file.mimetype,
      size: fileSize,
      uploader_id: user.id,
      password_hash: passwordHash,
      expires_at: expiresAt,
      is_private: isPrivate,
    });

    users.addStorage(user.id, fileSize);

    analytics.record({
      file_id: fileId,
      user_id: user.id,
      event: 'upload',
      ip: getClientIp(req),
      user_agent: req.headers['user-agent'],
    });

    const host = settings.get('site_name') || req.hostname;
    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const fileUrl = `${baseUrl}/f/${slug}`;
    const rawUrl = `${baseUrl}/raw/${slug}`;

    notifyDiscord(buildUserEmbed(user, {
      title: '📤 New upload',
      description: `**${user.username}** uploaded **${fileRecord.original_name}** (${formatBytes(fileSize)})`,
      url: fileUrl,
      thumbnail: isImage(req.file.mimetype) && !isPrivate ? rawUrl : null,
    }));

    res.json({
      success: true,
      id: fileId,
      slug,
      url: fileUrl,
      raw: rawUrl,
      filename: fileRecord.original_name,
      size: fileSize,
      mime_type: req.file.mimetype,
      expires_at: expiresAt,
    });
  });
});

// ── GET /f/:slug - file view page ──────────────────────────────────────────────
router.get('/f/:slug', optionalAuth, (req, res) => {
  const file = files.getBySlug(req.params.slug);
  if (!file) return res.status(404).send(renderError(404, 'File not found'));

  if (file.expires_at && new Date(file.expires_at) < new Date()) {
    return res.status(410).send(renderError(410, 'This file has expired'));
  }

  if (file.is_private && (!req.user || req.user.id !== file.uploader_id)) {
    const isAdmin = req.user && (req.user.role === 'admin' || req.user.role === 'mod');
    if (!isAdmin) return res.status(403).send(renderError(403, 'Private file'));
  }

  files.incrementViews(file.id);
  analytics.record({
    file_id: file.id,
    event: 'view',
    ip: getClientIp(req),
    user_agent: req.headers['user-agent'],
    referer: req.headers['referer'] || null,
  });

  const baseUrl = `${req.protocol}://${req.get('host')}`;
  const rawUrl = `${baseUrl}/raw/${file.slug}`;
  const uploader = users.getById(file.uploader_id);
  res.send(renderFileView(file, rawUrl, baseUrl, uploader));
});

// ── GET /raw/:slug - raw file serve ───────────────────────────────────────────
router.get('/raw/:slug', optionalAuth, (req, res) => {
  const file = files.getBySlug(req.params.slug);
  if (!file) return res.status(404).json({ error: 'File not found' });

  if (file.expires_at && new Date(file.expires_at) < new Date()) {
    return res.status(410).json({ error: 'File expired' });
  }

  if (file.is_private && (!req.user || req.user.id !== file.uploader_id)) {
    const isAdmin = req.user && (req.user.role === 'admin' || req.user.role === 'mod');
    if (!isAdmin) return res.status(403).json({ error: 'Private file' });
  }

  const filePath = getUploadPath(file.filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'File missing from disk' });

  files.incrementDownloads(file.id);

  const inline = ['image/', 'video/', 'audio/', 'text/'].some(t => file.mime_type.startsWith(t));
  const disposition = inline ? 'inline' : `attachment; filename="${file.original_name}"`;

  res.setHeader('Content-Type', file.mime_type);
  res.setHeader('Content-Disposition', disposition);
  res.setHeader('Content-Length', file.size);
  res.setHeader('Cache-Control', 'public, max-age=31536000');
  fs.createReadStream(filePath).pipe(res);
});

// ── DELETE /api/files/:slug — moves to trash (disk file kept until purge) ─────
router.delete('/api/files/:slug', requireAuthOrKey, (req, res) => {
  const file = files.getBySlug(req.params.slug);
  if (!file) return res.status(404).json({ error: 'File not found' });

  const isOwner = file.uploader_id === req.user.id;
  const isAdmin = req.user.role === 'admin' || req.user.role === 'mod';
  if (!isOwner && !isAdmin) return res.status(403).json({ error: 'Forbidden' });

  files.delete(file.id);
  users.freeStorage(file.uploader_id, file.size);

  analytics.record({ file_id: file.id, user_id: req.user.id, event: 'delete', ip: getClientIp(req) });
  res.json({ success: true });
});

// ── GET /api/files/trash — list your trashed files ─────────────────────────────
router.get('/api/files/trash', requireAuthOrKey, (req, res) => {
  const retentionDays = parseInt(settings.get('trash_retention_days') || '30');
  res.json({ files: files.listTrashByUser(req.user.id), retention_days: retentionDays });
});

// ── POST /api/files/:slug/restore — pull a file back out of trash ─────────────
router.post('/api/files/:slug/restore', requireAuthOrKey, (req, res) => {
  const target = files.listTrashByUser(req.user.id).find(f => f.slug === req.params.slug);
  if (!target) return res.status(404).json({ error: 'Not found in your trash' });

  files.restore(target.id);
  users.addStorage(target.uploader_id, target.size);
  res.json({ success: true });
});

// ── DELETE /api/files/:slug/permanent — purge a trashed file immediately ──────
router.delete('/api/files/:slug/permanent', requireAuthOrKey, (req, res) => {
  const target = files.listTrashByUser(req.user.id).find(f => f.slug === req.params.slug);
  if (!target) return res.status(404).json({ error: 'Not found in your trash' });
  deleteFile(target.filename);
  files.hardDelete(target.id);
  res.json({ success: true });
});

// ── PATCH /api/files/:slug/album — assign or unassign an album ────────────────
router.patch('/api/files/:slug/album', requireAuthOrKey, (req, res) => {
  const file = files.getBySlug(req.params.slug);
  if (!file) return res.status(404).json({ error: 'File not found' });
  if (file.uploader_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const { album_id } = req.body;
  if (album_id) {
    const album = albums.getById(album_id);
    if (!album || album.owner_id !== req.user.id) return res.status(404).json({ error: 'Album not found' });
  }
  files.setAlbum(file.id, album_id || null);
  res.json({ success: true });
});

// ── GET /api/files - list user's files ────────────────────────────────────────
router.get('/api/files', requireAuthOrKey, (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = Math.min(100, parseInt(req.query.limit) || 20);
  const offset = (page - 1) * limit;
  const { paginate } = require('./utils');

  const total = files.countByUser(req.user.id);
  const list = files.listByUser(req.user.id, limit, offset);
  const baseUrl = `${req.protocol}://${req.get('host')}`;

  res.json({
    files: list.map(f => ({
      ...f,
      url: `${baseUrl}/f/${f.slug}`,
      raw: `${baseUrl}/raw/${f.slug}`,
    })),
    pagination: paginate(total, page, limit),
  });
});

// ── HTML templates ─────────────────────────────────────────────────────────────
function renderFileView(file, rawUrl, baseUrl, uploader) {
  const mime = file.mime_type;
  const isImg = mime.startsWith('image/');
  const isVid = mime.startsWith('video/');
  const isAud = mime.startsWith('audio/');
  const isTxt = mime.startsWith('text/');

  let preview = '';
  if (isImg) {
    preview = `<div class="preview"><img src="${rawUrl}" alt="${file.original_name}" loading="lazy"></div>`;
  } else if (isVid) {
    preview = `<div class="preview"><video controls preload="metadata"><source src="${rawUrl}" type="${mime}">Your browser does not support video.</video></div>`;
  } else if (isAud) {
    preview = `<div class="preview audio-preview"><audio controls preload="metadata"><source src="${rawUrl}" type="${mime}"></audio></div>`;
  } else {
    preview = `<div class="preview no-preview"><div class="file-icon">📄</div><p class="mime">${mime}</p></div>`;
  }

  const sizeFmt = require('./utils').formatBytes(file.size);

  // The uploader can override how their file's link unfurls in Discord/etc.
  // (title, description, embed color, site name) — falls back to sane
  // defaults when they haven't enabled it. All values are user-supplied free
  // text, so they're HTML-escaped before going into meta tag attributes.
  const branded = uploader && uploader.embed_enabled;
  const vars = { filename: file.original_name, size: sizeFmt, uploader: uploader ? uploader.username : '' };
  const embedTitle = branded && uploader.embed_title ? applyEmbedTemplate(uploader.embed_title, vars) : file.original_name;
  const embedDescription = branded && uploader.embed_description ? applyEmbedTemplate(uploader.embed_description, vars) : `Shared via px.host — ${sizeFmt}`;
  const embedColor = resolveEmbedColor(uploader);
  const embedSiteName = (branded && uploader.embed_site_name) ? uploader.embed_site_name : 'px.host';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(embedTitle)}</title>
  <meta property="og:title" content="${escapeHtml(embedTitle)}">
  <meta property="og:site_name" content="${escapeHtml(embedSiteName)}">
  <meta name="theme-color" content="${embedColor}">
  ${isImg ? `<meta property="og:image" content="${rawUrl}"><meta name="twitter:card" content="summary_large_image">` : ''}
  <meta property="og:description" content="${escapeHtml(embedDescription)}">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root { --bg: #0a0a0b; --bg1: #111114; --bg2: #18181c; --border: rgba(255,255,255,0.08);
            --text: #f0f0f2; --text2: #9898a6; --accent: #6c6cff; }
    body { font-family: system-ui, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh;
           display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 24px; }
    .card { background: var(--bg1); border: 1px solid var(--border); border-radius: 14px;
            max-width: 800px; width: 100%; overflow: hidden; }
    .header { padding: 20px 24px; border-bottom: 1px solid var(--border);
              display: flex; align-items: center; justify-content: space-between; }
    .filename { font-size: 15px; font-weight: 600; word-break: break-all; }
    .meta { font-size: 12px; color: var(--text2); margin-top: 4px; }
    .preview { padding: 24px; display: flex; align-items: center; justify-content: center; min-height: 200px; }
    .preview img { max-width: 100%; max-height: 70vh; border-radius: 8px; object-fit: contain; }
    .preview video { max-width: 100%; max-height: 70vh; border-radius: 8px; }
    .preview audio { width: 100%; }
    .audio-preview { flex-direction: column; gap: 16px; }
    .no-preview { flex-direction: column; gap: 12px; color: var(--text2); }
    .file-icon { font-size: 64px; }
    .mime { font-size: 13px; font-family: monospace; }
    .footer { padding: 16px 24px; border-top: 1px solid var(--border); display: flex; gap: 10px; align-items: center; }
    .btn { padding: 9px 18px; border-radius: 8px; font-size: 13px; font-weight: 500; cursor: pointer;
           text-decoration: none; border: 1px solid var(--border); background: var(--bg2); color: var(--text); }
    .btn-primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .btn:hover { opacity: 0.85; }
    .stats { margin-left: auto; font-size: 12px; color: var(--text2); }
    .logo { font-size: 12px; color: var(--text2); text-decoration: none; }
  </style>
</head>
<body>
  <div class="card">
    <div class="header">
      <div>
        <div class="filename">${file.original_name}</div>
        <div class="meta">${sizeFmt} · ${mime} · Uploaded ${new Date(file.created_at).toLocaleDateString()}</div>
      </div>
    </div>
    ${preview}
    <div class="footer">
      <a class="btn btn-primary" href="${rawUrl}" download="${file.original_name}">Download</a>
      <a class="btn" href="${rawUrl}" target="_blank">Open raw</a>
      <div class="stats">${file.views.toLocaleString()} views · ${file.downloads.toLocaleString()} downloads</div>
    </div>
  </div>
  <a href="${baseUrl}" class="logo" style="margin-top:20px">px.host</a>
</body>
</html>`;
}

function renderError(code, msg) {
  return `<!DOCTYPE html><html><head><title>${code}</title>
  <style>body{background:#0a0a0b;color:#f0f0f2;font-family:system-ui;display:flex;align-items:center;justify-content:center;min-height:100vh;flex-direction:column;gap:8px}
  h1{font-size:64px;color:#6c6cff}p{color:#9898a6}a{color:#6c6cff}</style></head>
  <body><h1>${code}</h1><p>${msg}</p><a href="/">← px.host</a></body></html>`;
}

module.exports = router;
