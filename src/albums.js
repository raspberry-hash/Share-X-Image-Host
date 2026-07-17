const express = require('express');
const { v4: uuidv4 } = require('uuid');
const router = express.Router();

const { albums, files } = require('./db');
const { requireAuth, optionalAuth } = require('./auth');
const { randomSlug } = require('./utils');

// ── POST /api/albums ────────────────────────────────────────────────────────────
router.post('/api/albums', requireAuth, (req, res) => {
  const name = (req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Album name required' });
  if (name.length > 80) return res.status(400).json({ error: 'Album name too long' });

  let slug = randomSlug(8);
  while (albums.getBySlug(slug)) slug = randomSlug(8);

  const album = albums.create({
    id: uuidv4(), slug, name, owner_id: req.user.id, is_private: !!req.body.is_private,
  });
  res.json({ album });
});

// ── GET /api/albums — your own albums, with file counts ───────────────────────
router.get('/api/albums', requireAuth, (req, res) => {
  const list = albums.listByOwner(req.user.id).map(a => ({ ...a, file_count: files.countByAlbum(a.id) }));
  res.json({ albums: list });
});

// ── GET /api/albums/:id — album detail + its files (owner only) ───────────────
router.get('/api/albums/:id', requireAuth, (req, res) => {
  const album = albums.getById(req.params.id);
  if (!album) return res.status(404).json({ error: 'Album not found' });
  if (album.owner_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.json({
    album: { ...album, share_url: `${baseUrl}/a/${album.slug}` },
    files: files.listByAlbum(album.id).map(f => ({ ...f, url: `${baseUrl}/f/${f.slug}` })),
  });
});

// ── PATCH /api/albums/:id ───────────────────────────────────────────────────────
router.patch('/api/albums/:id', requireAuth, (req, res) => {
  const album = albums.getById(req.params.id);
  if (!album) return res.status(404).json({ error: 'Album not found' });
  if (album.owner_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });

  const updates = {};
  if (req.body.name !== undefined) {
    const name = String(req.body.name).trim();
    if (!name) return res.status(400).json({ error: 'Album name required' });
    updates.name = name;
  }
  if (req.body.is_private !== undefined) updates.is_private = req.body.is_private ? 1 : 0;
  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });

  albums.update(album.id, updates);
  res.json({ album: albums.getById(album.id) });
});

// ── DELETE /api/albums/:id — deletes the album, keeps the files ───────────────
router.delete('/api/albums/:id', requireAuth, (req, res) => {
  const album = albums.getById(req.params.id);
  if (!album) return res.status(404).json({ error: 'Album not found' });
  if (album.owner_id !== req.user.id && req.user.role !== 'admin') return res.status(403).json({ error: 'Forbidden' });
  files.clearAlbum(album.id);
  albums.delete(album.id);
  res.json({ success: true });
});

// ── GET /a/:slug — public gallery page ─────────────────────────────────────────
router.get('/a/:slug', optionalAuth, (req, res) => {
  const album = albums.getBySlug(req.params.slug);
  if (!album) return res.status(404).send(renderError(404, 'Album not found'));

  if (album.is_private) {
    const isOwner = req.user && req.user.id === album.owner_id;
    const isAdmin = req.user && (req.user.role === 'admin' || req.user.role === 'mod');
    if (!isOwner && !isAdmin) return res.status(403).send(renderError(403, 'Private album'));
  }

  const baseUrl = `${req.protocol}://${req.get('host')}`;
  const items = files.listByAlbum(album.id).filter(f => !f.is_private || (req.user && req.user.id === album.owner_id));
  res.send(renderAlbumView(album, items, baseUrl));
});

function renderAlbumView(album, items, baseUrl) {
  const cards = items.length ? items.map(f => {
    const rawUrl = `${baseUrl}/raw/${f.slug}`;
    const fileUrl = `${baseUrl}/f/${f.slug}`;
    const isImg = f.mime_type.startsWith('image/');
    const thumb = isImg
      ? `<img src="${rawUrl}" alt="${f.original_name}" loading="lazy">`
      : `<div class="file-icon">📄</div>`;
    return `<a class="tile" href="${fileUrl}">${thumb}<div class="tile-name">${f.original_name}</div></a>`;
  }).join('') : `<div class="empty">This album is empty.</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${album.name} — px.host</title>
  <meta property="og:title" content="${album.name}">
  <meta property="og:description" content="An album on px.host — ${items.length} file${items.length===1?'':'s'}">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root { --bg: #0a0a0b; --bg1: #111114; --bg2: #18181c; --border: rgba(255,255,255,0.08);
            --text: #f0f0f2; --text2: #9898a6; --accent: #6c6cff; }
    body { font-family: system-ui, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; padding: 40px 24px; }
    .wrap { max-width: 1000px; margin: 0 auto; }
    .header { margin-bottom: 28px; }
    .header h1 { font-size: 28px; font-weight: 700; }
    .header p { color: var(--text2); font-size: 13px; margin-top: 6px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 14px; }
    .tile { background: var(--bg1); border: 1px solid var(--border); border-radius: 12px; overflow: hidden;
            text-decoration: none; color: var(--text); display: flex; flex-direction: column; }
    .tile img { width: 100%; height: 140px; object-fit: cover; display: block; }
    .tile .file-icon { width: 100%; height: 140px; display: flex; align-items: center; justify-content: center; font-size: 40px; background: var(--bg2); }
    .tile-name { padding: 10px 12px; font-size: 12px; word-break: break-all; }
    .empty { color: var(--text2); text-align: center; padding: 60px; }
    .logo { color: var(--text2); text-decoration: none; font-size: 12px; display: block; margin-top: 30px; text-align: center; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <h1>${album.name}</h1>
      <p>${items.length} file${items.length===1?'':'s'}</p>
    </div>
    <div class="grid">${cards}</div>
  </div>
  <a href="${baseUrl}" class="logo">px.host</a>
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
