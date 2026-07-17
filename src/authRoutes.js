const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { authenticator } = require('otplib');
const QRCode = require('qrcode');
const router = express.Router();

const { users, invites, sessions, settings, analytics } = require('./db');
const { hashPassword, verifyPassword, createSession, requireAuth, requireAuthOrKey, requireVerified, generatePending2FAToken, verifyPending2FAToken } = require('./auth');
const { generateApiKey, generateInviteCode, generateVerificationCode, notifyDiscord, getClientIp, buildUserEmbed } = require('./utils');
const { sendVerificationEmail } = require('./mailer');

const VERIFICATION_CODE_TTL_MS = 15 * 60 * 1000;
const MAX_VERIFICATION_ATTEMPTS = 5;

// ── POST /api/auth/register ────────────────────────────────────────────────────
router.post('/api/auth/register', async (req, res) => {
  try {
    const { username, email, password, invite_code } = req.body;

    if (!username || !email || !password) {
      return res.status(400).json({ error: 'Username, email and password required' });
    }
    if (username.length < 3 || username.length > 30) {
      return res.status(400).json({ error: 'Username must be 3-30 characters' });
    }
    if (!/^[a-zA-Z0-9_-]+$/.test(username)) {
      return res.status(400).json({ error: 'Username may only contain letters, numbers, _ and -' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Invalid email address' });
    }
    if (password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters' });
    }

    // First-ever user becomes admin, skips invite. Everyone after that needs
    // a valid, unused invite code — there is no bypass.
    const userCount = users.count();
    const isFirstUser = userCount === 0;
    const ip = getClientIp(req);

    // One account per network by default — the whole point of "invite-only" is
    // undermined if someone can just re-register from the same IP to farm invites
    // or dodge a ban. Admins can turn this off in Settings if it's too strict
    // (shared offices, dorms, VPN exit nodes, etc).
    const restrictMultiAccount = settings.get('restrict_multi_account') !== 'false';
    if (!isFirstUser && restrictMultiAccount && ip) {
      const existing = users.getByRegistrationIp(ip);
      if (existing) {
        analytics.record({ event: 'register_blocked', ip, user_agent: req.headers['user-agent'], detail: `attempted username: ${username}` });
        return res.status(409).json({ error: 'An account has already been registered from this network.' });
      }
    }

    let inviteRecord = null;
    if (!isFirstUser) {
      if (!invite_code) return res.status(400).json({ error: 'Invite code required' });
      inviteRecord = invites.getByCode(invite_code.toUpperCase());
      if (!inviteRecord) return res.status(400).json({ error: 'Invalid invite code' });
      if (inviteRecord.used_by) return res.status(400).json({ error: 'Invite code already used' });
      if (inviteRecord.expires_at && new Date(inviteRecord.expires_at) < new Date()) {
        return res.status(400).json({ error: 'Invite code expired' });
      }
    }

    if (users.getByUsername(username)) {
      return res.status(409).json({ error: 'Username already taken' });
    }
    if (users.getByEmail(email)) {
      return res.status(409).json({ error: 'Email already registered' });
    }

    const passwordHash = await hashPassword(password);
    const userId = uuidv4();
    const apiKey = generateApiKey();
    const storageLimit = parseInt(settings.get('default_storage_limit') || String(5 * 1024 ** 3));

    // The founding admin is auto-verified (bootstrap) — everyone else gets a
    // 6-digit email code before they can upload or invite anyone.
    const verificationCode = isFirstUser ? null : generateVerificationCode();
    const verificationExpires = isFirstUser ? null : new Date(Date.now() + VERIFICATION_CODE_TTL_MS).toISOString();

    const user = users.create({
      id: userId,
      username,
      email,
      password_hash: passwordHash,
      role: isFirstUser ? 'admin' : 'user',
      api_key: apiKey,
      storage_limit: storageLimit,
      invite_code: isFirstUser ? generateInviteCode() : (inviteRecord ? invite_code : null),
      invited_by: inviteRecord ? inviteRecord.created_by : null,
      verified: isFirstUser ? 1 : 0,
      registration_ip: ip,
    });

    if (verificationCode) {
      users.update(userId, { verification_code: verificationCode, verification_expires: verificationExpires });
      sendVerificationEmail(email, verificationCode).catch(() => {});
    }

    if (inviteRecord) {
      invites.use(invite_code.toUpperCase(), userId);
      const bonusBytes = parseInt(settings.get('referral_bonus_bytes') || '1073741824');
      if (bonusBytes > 0) users.addStorageLimit(inviteRecord.created_by, bonusBytes);
      const inviter = users.getById(inviteRecord.created_by);
      notifyDiscord(buildUserEmbed(user, {
        title: '🎉 New member',
        description: `**${username}** just joined px.host, invited by **${inviter ? inviter.username : 'someone'}**`,
      }));
    } else if (isFirstUser) {
      notifyDiscord(buildUserEmbed(user, {
        title: '🚀 Founding admin',
        description: `**${username}** registered as the founding admin of px.host`,
      }));
    }

    analytics.record({ user_id: userId, event: 'register', ip, user_agent: req.headers['user-agent'] });

    const token = await createSession(userId, req);

    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 86400 * 1000,
    });

    res.json({
      success: true,
      user: safeUser(user),
      token,
    });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// ── POST /api/auth/login ───────────────────────────────────────────────────────
router.post('/api/auth/login', async (req, res) => {
  const ip = getClientIp(req);
  const userAgent = req.headers['user-agent'];
  try {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

    const user = users.getByUsername(username) || users.getByEmail(username);
    if (!user) {
      analytics.record({ event: 'login_failed', ip, user_agent: userAgent, detail: `attempted username: ${username}` });
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    if (user.banned) return res.status(403).json({ error: `Account suspended${user.ban_reason ? ': ' + user.ban_reason : ''}` });

    const ok = await verifyPassword(password, user.password_hash);
    if (!ok) {
      analytics.record({ user_id: user.id, event: 'login_failed', ip, user_agent: userAgent });
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (user.totp_enabled) {
      const pendingToken = generatePending2FAToken(user.id);
      return res.json({ success: true, requires_2fa: true, pending_token: pendingToken });
    }

    const token = await createSession(user.id, req);
    analytics.record({ user_id: user.id, event: 'login', ip, user_agent: userAgent });

    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 86400 * 1000,
    });

    res.json({ success: true, user: safeUser(user), token });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

// ── POST /api/auth/2fa/login — complete login after a TOTP challenge ───────────
router.post('/api/auth/2fa/login', async (req, res) => {
  try {
    const { pending_token, code } = req.body;
    if (!pending_token || !code) return res.status(400).json({ error: 'Pending token and code required' });

    const payload = verifyPending2FAToken(pending_token);
    if (!payload) return res.status(401).json({ error: 'Invalid or expired 2FA challenge — log in again' });

    const user = users.getById(payload.uid);
    if (!user || user.banned) return res.status(401).json({ error: 'Account suspended' });
    if (!user.totp_enabled || !user.totp_secret) return res.status(400).json({ error: '2FA is not enabled on this account' });

    if (!authenticator.check(String(code).trim(), user.totp_secret)) {
      analytics.record({ user_id: user.id, event: 'login_failed', ip: getClientIp(req), user_agent: req.headers['user-agent'], detail: '2fa code rejected' });
      return res.status(401).json({ error: 'Invalid code' });
    }

    const token = await createSession(user.id, req);
    analytics.record({ user_id: user.id, event: 'login', ip: getClientIp(req), user_agent: req.headers['user-agent'] });
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: 30 * 86400 * 1000,
    });
    res.json({ success: true, user: safeUser(user), token });
  } catch (err) {
    console.error('2FA login error:', err);
    res.status(500).json({ error: '2FA login failed' });
  }
});

// ── POST /api/auth/logout ──────────────────────────────────────────────────────
router.post('/api/auth/logout', requireAuth, (req, res) => {
  sessions.delete(req.token);
  res.clearCookie('token');
  res.json({ success: true });
});

// ── GET /api/auth/me ───────────────────────────────────────────────────────────
router.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: safeUser(req.user) });
});

// ── POST /api/auth/regenerate-key ──────────────────────────────────────────────
router.post('/api/auth/regenerate-key', requireAuth, (req, res) => {
  const newKey = generateApiKey();
  users.update(req.user.id, { api_key: newKey });
  res.json({ api_key: newKey });
});

// ── PATCH /api/auth/profile — self-service account settings ───────────────────
router.patch('/api/auth/profile', requireAuth, (req, res) => {
  const b = req.body;
  const updates = {};

  if (b.profile_public !== undefined) updates.profile_public = b.profile_public ? 1 : 0;
  if (b.embed_enabled !== undefined) updates.embed_enabled = b.embed_enabled ? 1 : 0;

  if (b.embed_title !== undefined) {
    const v = String(b.embed_title || '').trim();
    if (v.length > 100) return res.status(400).json({ error: 'Embed title must be 100 characters or fewer' });
    updates.embed_title = v || null;
  }
  if (b.embed_description !== undefined) {
    const v = String(b.embed_description || '').trim();
    if (v.length > 200) return res.status(400).json({ error: 'Embed description must be 200 characters or fewer' });
    updates.embed_description = v || null;
  }
  if (b.embed_site_name !== undefined) {
    const v = String(b.embed_site_name || '').trim();
    if (v.length > 50) return res.status(400).json({ error: 'Embed site name must be 50 characters or fewer' });
    updates.embed_site_name = v || null;
  }
  if (b.embed_color !== undefined) {
    const v = String(b.embed_color || '').trim();
    if (v && !/^#[0-9a-fA-F]{6}$/.test(v)) return res.status(400).json({ error: 'Embed color must be a hex code like #6c6cff' });
    updates.embed_color = v || null;
  }

  if (!Object.keys(updates).length) return res.status(400).json({ error: 'Nothing to update' });
  users.update(req.user.id, updates);
  res.json({ user: safeUser(users.getById(req.user.id)) });
});

// ── POST /api/auth/verify-email ────────────────────────────────────────────────
router.post('/api/auth/verify-email', requireAuth, (req, res) => {
  const user = req.user;
  if (user.verified) return res.status(400).json({ error: 'Already verified' });
  if (!user.verification_code) return res.status(400).json({ error: 'No verification code pending — request a new one' });
  if (user.verification_attempts >= MAX_VERIFICATION_ATTEMPTS) {
    return res.status(429).json({ error: 'Too many incorrect attempts — request a new code' });
  }
  if (user.verification_expires && new Date(user.verification_expires) < new Date()) {
    return res.status(410).json({ error: 'Code expired — request a new one' });
  }

  const { code } = req.body;
  if (!code || String(code).trim() !== user.verification_code) {
    users.update(user.id, { verification_attempts: user.verification_attempts + 1 });
    return res.status(400).json({ error: 'Incorrect code' });
  }

  users.update(user.id, { verified: 1, verification_code: null, verification_expires: null, verification_attempts: 0 });
  res.json({ success: true });
});

// ── POST /api/auth/resend-verification ─────────────────────────────────────────
router.post('/api/auth/resend-verification', requireAuth, async (req, res) => {
  if (req.user.verified) return res.status(400).json({ error: 'Already verified' });
  const code = generateVerificationCode();
  const expires = new Date(Date.now() + VERIFICATION_CODE_TTL_MS).toISOString();
  users.update(req.user.id, { verification_code: code, verification_expires: expires, verification_attempts: 0 });
  const sent = await sendVerificationEmail(req.user.email, code);
  res.json({ success: true, emailed: sent });
});

// ── 2FA ─────────────────────────────────────────────────────────────────────────
// POST /api/auth/2fa/setup — generates a secret + QR code, not yet enabled
router.post('/api/auth/2fa/setup', requireAuth, async (req, res) => {
  if (req.user.totp_enabled) return res.status(400).json({ error: '2FA is already enabled — disable it first' });
  const secret = authenticator.generateSecret();
  const otpauthUrl = authenticator.keyuri(req.user.email, 'px.host', secret);
  users.update(req.user.id, { totp_secret: secret });
  try {
    const qr = await QRCode.toDataURL(otpauthUrl);
    res.json({ secret, otpauth_url: otpauthUrl, qr });
  } catch (err) {
    console.error('QR generation error:', err);
    res.status(500).json({ error: 'Could not generate QR code' });
  }
});

// POST /api/auth/2fa/verify — confirms setup with a code from the authenticator app
router.post('/api/auth/2fa/verify', requireAuth, (req, res) => {
  const { code } = req.body;
  const user = users.getById(req.user.id);
  if (!user.totp_secret) return res.status(400).json({ error: 'Run 2FA setup first' });
  if (!code || !authenticator.check(String(code).trim(), user.totp_secret)) {
    return res.status(400).json({ error: 'Invalid code' });
  }
  users.update(user.id, { totp_enabled: 1 });
  res.json({ success: true });
});

// POST /api/auth/2fa/disable — requires a valid current code
router.post('/api/auth/2fa/disable', requireAuth, (req, res) => {
  const { code } = req.body;
  const user = users.getById(req.user.id);
  if (!user.totp_enabled) return res.status(400).json({ error: '2FA is not enabled' });
  if (!code || !authenticator.check(String(code).trim(), user.totp_secret)) {
    return res.status(400).json({ error: 'Invalid code' });
  }
  users.update(user.id, { totp_enabled: 0, totp_secret: null });
  res.json({ success: true });
});

// ── GET /api/invites ───────────────────────────────────────────────────────────
router.get('/api/invites', requireAuthOrKey, (req, res) => {
  const list = invites.listByUser(req.user.id);
  const bonusBytes = parseInt(settings.get('referral_bonus_bytes') || '0');
  res.json({ invites: list, bonus_bytes: bonusBytes });
});

// ── POST /api/invites ──────────────────────────────────────────────────────────
router.post('/api/invites', requireAuthOrKey, requireVerified, (req, res) => {
  const user = req.user;

  // Limit invite creation (admins unlimited, users max 5 unused at a time)
  if (user.role === 'user') {
    const unused = invites.countUnused(user.id);
    if (unused >= 5) return res.status(429).json({ error: 'Maximum 5 unused invites at a time' });
  }

  const code = generateInviteCode();
  const body = req.body || {};
  const expiresAt = body.expires_in_days
    ? new Date(Date.now() + parseInt(body.expires_in_days) * 86400000).toISOString()
    : null;

  const invite = invites.create({ id: uuidv4(), code, created_by: user.id, expires_at: expiresAt });
  res.json({ invite });
});

// ── DELETE /api/invites/:id ────────────────────────────────────────────────────
router.delete('/api/invites/:id', requireAuthOrKey, (req, res) => {
  const invite = invites.getById(req.params.id);
  if (!invite) return res.status(404).json({ error: 'Not found' });
  if (invite.created_by !== req.user.id && req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  if (invite.used_by) return res.status(400).json({ error: 'Cannot delete a used invite' });
  invites.delete(invite.id);
  res.json({ success: true });
});

function safeUser(u) {
  const { password_hash, totp_secret, verification_code, ...safe } = u;
  return safe;
}

module.exports = router;
