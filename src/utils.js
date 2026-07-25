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

function randomHexColor() {
  return '#' + Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, '0');
}

// Resolves the actual color to render for a user right now — handles the
// "random on every render" option, which is why this can't just be a plain
// field lookup. Used by both the file-page theme-color tag and Discord embeds
// so the two surfaces always agree.
function resolveEmbedColor(user) {
  if (!user || !user.embed_enabled) return DEFAULT_EMBED_COLOR;
  if (user.embed_random_color) return randomHexColor();
  return normalizeHexColor(user.embed_color);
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
// custom branding when they've enabled it, falling back to site defaults
// otherwise. Some fields (footer text, author link/icon, timestamp,
// thumbnail-vs-large-image) only make sense for a bot-posted embed and have
// no equivalent in the file-page's Open Graph tags — see resolveEmbedColor()
// and the theme-color tag in files.js for what's shared between the two.
function buildUserEmbed(user, { title, description, url, thumbnail }) {
  const branded = user && user.embed_enabled;
  const embed = {
    title,
    description,
    url,
    color: hexToDiscordColor(resolveEmbedColor(user)),
    author: {
      name: (branded && user.embed_site_name) ? user.embed_site_name : (user ? user.username : 'px.host'),
      url: (branded && user.embed_author_url) ? user.embed_author_url : undefined,
      icon_url: (branded && user.embed_author_icon) ? user.embed_author_icon : undefined,
    },
    footer: { text: (branded && user.embed_footer_text) ? user.embed_footer_text : 'px.host' },
  };
  if (!branded || user.embed_show_timestamp !== 0) embed.timestamp = new Date().toISOString();
  if (thumbnail) {
    const key = (branded && user.embed_image_style === 'large') ? 'image' : 'thumbnail';
    embed[key] = { url: thumbnail };
  }
  return { embeds: [embed] };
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
  getClientIp, paginate, notifyDiscord, escapeHtml, normalizeHexColor, hexToDiscordColor, resolveEmbedColor,
  applyEmbedTemplate, buildUserEmbed, UPLOAD_DIR,
};
