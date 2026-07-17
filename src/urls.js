const express = require('express');
const { v4: uuidv4 } = require('uuid');
const QRCode = require('qrcode');
const router = express.Router();

const { shortUrls, analytics, settings } = require('./db');
const { requireAuthOrKey } = require('./auth');
const { randomSlug, getClientIp } = require('./utils');

// ── POST /api/urls ─────────────────────────────────────────────────────────────
router.post('/api/urls', requireAuthOrKey, (req, res) => {
  const { destination, custom_slug, expires_in_days } = req.body;

  if (!destination) return res.status(400).json({ error: 'Destination URL required' });
  try { new URL(destination); } catch { return res.status(400).json({ error: 'Invalid destination URL' }); }

  let slug = custom_slug ? custom_slug.replace(/[^a-zA-Z0-9_-]/g, '') : randomSlug(6);
  if (slug.length < 2) return res.status(400).json({ error: 'Custom slug too short' });
  if (slug.length > 50) return res.status(400).json({ error: 'Custom slug too long' });

  if (shortUrls.getBySlug(slug)) {
    if (custom_slug) return res.status(409).json({ error: 'Slug already taken' });
    slug = randomSlug(8);
  }

  const expiresAt = expires_in_days
    ? new Date(Date.now() + parseInt(expires_in_days) * 86400000).toISOString()
    : null;

  const record = shortUrls.create({
    id: uuidv4(),
    slug,
    destination,
    creator_id: req.user.id,
    expires_at: expiresAt,
  });

  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.json({ ...record, short_url: `${baseUrl}/u/${slug}` });
});

// ── GET /api/urls ──────────────────────────────────────────────────────────────
router.get('/api/urls', requireAuthOrKey, (req, res) => {
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const limit = Math.min(100, parseInt(req.query.limit) || 20);
  const offset = (page - 1) * limit;
  const list = shortUrls.listByUser(req.user.id, limit, offset);
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  res.json({ urls: list.map(u => ({ ...u, short_url: `${baseUrl}/u/${u.slug}` })) });
});

// ── DELETE /api/urls/:id ───────────────────────────────────────────────────────
router.delete('/api/urls/:id', requireAuthOrKey, (req, res) => {
  const url = shortUrls.getBySlug(req.params.id);
  if (!url) return res.status(404).json({ error: 'Not found' });
  if (url.creator_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  shortUrls.delete(url.id);
  res.json({ success: true });
});

// ── GET /api/urls/:slug/qr — QR code for a short URL as a data URL ────────────
router.get('/api/urls/:slug/qr', requireAuthOrKey, async (req, res) => {
  const url = shortUrls.getBySlug(req.params.slug);
  if (!url) return res.status(404).json({ error: 'Not found' });
  if (url.creator_id !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  const baseUrl = `${req.protocol}://${req.get('host')}`;
  try {
    const qr = await QRCode.toDataURL(`${baseUrl}/u/${url.slug}`);
    res.json({ qr });
  } catch (err) {
    console.error('QR generation error:', err);
    res.status(500).json({ error: 'Could not generate QR code' });
  }
});

// ── GET /u/:slug - redirect ────────────────────────────────────────────────────
router.get('/u/:slug', (req, res) => {
  const record = shortUrls.getBySlug(req.params.slug);
  if (!record) return res.status(404).send('Not found');
  if (record.expires_at && new Date(record.expires_at) < new Date()) {
    return res.status(410).send('Link expired');
  }
  shortUrls.incrementClicks(record.id);
  analytics.record({
    url_id: record.id,
    event: 'click',
    ip: getClientIp(req),
    user_agent: req.headers['user-agent'],
    referer: req.headers['referer'] || null,
  });
  res.redirect(301, record.destination);
});

module.exports = router;
