const path = require('path');
const fs = require('fs');
const mime = require('mime-types');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

// Ensure upload dir exists
if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// Random slug generator (nanoid-style, url-safe)
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
function randomSlug(length = 8) {
  let result = '';
  const bytes = require('crypto').randomBytes(length);
  for (let i = 0; i < length; i++) result += CHARS[bytes[i] % CHARS.length];
  return result;
}

function generateInviteCode() {
  const words = ['APEX', 'NEON', 'VOID', 'DARK', 'STAR', 'RUSH', 'FLUX', 'GRID', 'CYAN', 'PROX'];
  const word = words[Math.floor(Math.random() * words.length)];
  const suffix = randomSlug(4).toUpperCase();
  return `${word}-${suffix}`;
}

function generateApiKey() {
  return 'px-' + require('crypto').randomBytes(24).toString('hex');
}

// 6-digit email verification code. Uses crypto.randomInt (not Math.random) so
// it's not trivially predictable.
function generateVerificationCode() {
  return String(require('crypto').randomInt(100000, 1000000));
}

function getUploadPath(filename) {
  return path.join(UPLOAD_DIR, filename);
}

function deleteFile(filename) {
  const p = path.join(UPLOAD_DIR, filename);
  if (fs.existsSync(p)) {
    try { fs.unlinkSync(p); return true; } catch { return false; }
  }
  return false;
}

function formatBytes(bytes) {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

function isImage(mimetype) {
  return mimetype && mimetype.startsWith('image/');
}

function isVideo(mimetype) {
  return mimetype && mimetype.startsWith('video/');
}

function isAudio(mimetype) {
  return mimetype && mimetype.startsWith('audio/');
}

function isText(mimetype) {
  return mimetype && (mimetype.startsWith('text/') || mimetype === 'application/json' || mimetype === 'application/xml');
}

function getFileIcon(mimetype) {
  if (!mimetype) return 'file';
  if (isImage(mimetype)) return 'image';
  if (isVideo(mimetype)) return 'video';
  if (isAudio(mimetype)) return 'audio';
  if (isText(mimetype)) return 'text';
  if (mimetype.includes('zip') || mimetype.includes('tar') || mimetype.includes('gz') || mimetype.includes('rar')) return 'archive';
  if (mimetype.includes('pdf')) return 'pdf';
  return 'file';
}

function sanitizeFilename(name) {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 200);
}

function getClientIp(req) {
  return (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
}

// Fire-and-forget Discord notification. Never throws — a misconfigured or
// unreachable webhook must not break the request that triggered it. Accepts
// either a plain string (sent as `content`) or a full webhook payload object
// (e.g. `{ embeds: [...] }`) built via buildUserEmbed().
function notifyDiscord(payload) {
  const { settings } = require('./db');
  const url = settings.get('discord_webhook_url');
  if (!url) return;
  const body = typeof payload === 'string' ? { content: payload } : payload;
  fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => {});
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}

const DEFAULT_EMBED_COLOR = '#6c6cff';

// Validates a user-supplied hex color, falling back to the site accent if
// missing/malformed — used both for the theme-color meta tag (string) and
// Discord embed color (int, via hexToDiscordColor).
function normalizeHexColor(hex, fallback = DEFAULT_EMBED_COLOR) {
  return (hex && /^#[0-9a-fA-F]{6}$/.test(hex)) ? hex : fallback;
}

function hexToDiscordColor(hex) {
  return parseInt(normalizeHexColor(hex).slice(1), 16);
}

// Substitutes {filename}/{size}/{uploader} placeholders in a user's custom
// embed title/description templates.
function applyEmbedTemplate(str, vars) {
  return String(str)
    .replace(/\{filename\}/g, vars.filename || '')
    .replace(/\{size\}/g, vars.size || '')
    .replace(/\{uploader\}/g, vars.uploader || '');
}

// Builds a Discord webhook payload with one rich embed, styled with a user's
// custom branding (color/site name) when they've enabled it, falling back to
// site defaults otherwise. Used for both the admin notification webhook and
// (indirectly, via the same fields) the file-page link-preview meta tags.
function buildUserEmbed(user, { title, description, url, thumbnail }) {
  const branded = user && user.embed_enabled;
  return {
    embeds: [{
      title,
      description,
      url,
      color: hexToDiscordColor(branded ? user.embed_color : null),
      author: { name: (branded && user.embed_site_name) ? user.embed_site_name : (user ? user.username : 'px.host') },
      thumbnail: thumbnail ? { url: thumbnail } : undefined,
      timestamp: new Date().toISOString(),
      footer: { text: 'px.host' },
    }],
  };
}

function paginate(total, page, perPage) {
  const totalPages = Math.ceil(total / perPage);
  return {
    page,
    perPage,
    total,
    totalPages,
    hasNext: page < totalPages,
    hasPrev: page > 1,
  };
}

module.exports = {
  randomSlug, generateInviteCode, generateApiKey, generateVerificationCode, getUploadPath, deleteFile,
  formatBytes, isImage, isVideo, isAudio, isText, getFileIcon, sanitizeFilename,
  getClientIp, paginate, notifyDiscord, escapeHtml, normalizeHexColor, hexToDiscordColor,
  applyEmbedTemplate, buildUserEmbed, UPLOAD_DIR,
};
