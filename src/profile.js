const express = require('express');
const router = express.Router();

const { users, files } = require('./db');
const { optionalAuth } = require('./auth');

// ── GET /profile/:username — public gallery of a user's public files ──────────
router.get('/profile/:username', optionalAuth, (req, res) => {
  const user = users.getByUsername(req.params.username);
  if (!user || user.banned) return res.status(404).send(renderError(404, 'Profile not found'));

  const isOwner = req.user && req.user.id === user.id;
  const isAdmin = req.user && (req.user.role === 'admin' || req.user.role === 'mod');
  if (!user.profile_public && !isOwner && !isAdmin) {
    return res.status(403).send(renderError(403, 'This profile is private'));
  }

  const baseUrl = `${req.protocol}://${req.get('host')}`;
  const list = files.listPublicByUser(user.id, 100);
  res.send(renderProfile(user, list, baseUrl));
});

function renderProfile(user, items, baseUrl) {
  const cards = items.length ? items.map(f => {
    const rawUrl = `${baseUrl}/raw/${f.slug}`;
    const fileUrl = `${baseUrl}/f/${f.slug}`;
    const isImg = f.mime_type.startsWith('image/');
    const thumb = isImg
      ? `<img src="${rawUrl}" alt="${f.original_name}" loading="lazy">`
      : `<div class="file-icon">📄</div>`;
    return `<a class="tile" href="${fileUrl}">${thumb}<div class="tile-name">${f.original_name}</div></a>`;
  }).join('') : `<div class="empty">No public files yet.</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${user.username} — px.host</title>
  <meta property="og:title" content="${user.username} on px.host">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root { --bg: #0a0a0b; --bg1: #111114; --bg2: #18181c; --border: rgba(255,255,255,0.08);
            --text: #f0f0f2; --text2: #9898a6; --accent: #6c6cff; }
    body { font-family: system-ui, sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; padding: 40px 24px; }
    .wrap { max-width: 1000px; margin: 0 auto; }
    .header { display: flex; align-items: center; gap: 16px; margin-bottom: 28px; }
    .avatar { width: 56px; height: 56px; border-radius: 50%; background: var(--accent); color: #fff;
              display: flex; align-items: center; justify-content: center; font-size: 22px; font-weight: 700; flex-shrink: 0; }
    .header h1 { font-size: 24px; font-weight: 700; }
    .header p { color: var(--text2); font-size: 13px; margin-top: 4px; }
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
      <div class="avatar">${user.username[0].toUpperCase()}</div>
      <div>
        <h1>${user.username}</h1>
        <p>Member since ${new Date(user.created_at).toLocaleDateString()} · ${items.length} public file${items.length===1?'':'s'}</p>
      </div>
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
