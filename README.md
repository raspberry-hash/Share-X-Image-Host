# px.host

An invite-only file, image, and URL hosting platform with ShareX integration — similar to e-z.host.

📖 **Full API reference (every endpoint, request/response bodies, examples, error codes, rate limits):** run the server and visit `/docs`.

## Features

- **Invite-only, no bypass** — every account (besides the first, who becomes admin) needs a valid invite code to sign up
- **Invite chains** — any member can generate invite codes and invite others, who can invite others, and so on
- **Referral rewards** — inviters earn a configurable storage bonus each time their invite is redeemed
- **Invite leaderboard** — ranks members by redeemed invites and total downstream network size
- **Invite tree** — admins (only) can see the full who-invited-who graph, rendered as a nested org chart
- **File hosting** — upload any file type, serve via clean URLs (`/f/SLUG`)
- **Paste-to-upload** — paste an image anywhere on the dashboard to start an upload
- **Trash / recycle bin** — deleted files are recoverable until a configurable retention window passes, then auto-purged
- **Albums** — group files into shareable public or private galleries (`/a/SLUG`)
- **Public profile pages** — opt-in gallery of a member's public files at `/profile/username`
- **Image/video preview** — automatic inline preview for media files
- **URL shortener** — shorten URLs with custom slugs (`/u/SLUG`), with on-demand QR codes
- **Two-factor authentication** — TOTP (authenticator app) 2FA, optional per-account
- **Discord webhook notifications** — optional posts to a Discord channel on new signups and uploads, as rich embeds
- **Custom Discord embeds** — each user can brand how their file links unfurl in Discord (title/description/color/site name), which also carries over to the notification feed and includes an image thumbnail on upload
- **ShareX integration** — one-click `.sxcu` config download
- **CLI tool** — `pxhost upload/shorten/invites` from the command line, no dependencies beyond Node
- **Email verification** — a 6-digit code is emailed on registration; uploading and creating invites are blocked until verified (configurable)
- **IP banning** — ban a network outright; blocks all traffic from it site-wide, with a built-in safeguard so staff can never lock themselves out
- **IP activity log** — every registration, login, and failed login is logged with IP + user agent; admins get a duplicate-accounts-per-IP view too, for spotting abuse without an automatic block
- **Password change &amp; reset** — self-service change (current password required) and an email-code-based forgot-password flow; both invalidate other logged-in sessions
- **Session management** — see every device you're logged into (IP, user agent, when) and revoke any of them individually
- **Admin audit log** — every ban/unban/delete/role-change/settings-change/IP-ban is recorded with who did it and when (admin-only)
- **Virus scanning** — optional ClamAV integration scans uploads before they're stored, with a "required" mode to fail closed if the scanner's unreachable
- **Analytics** — per-file view/download stats, site-wide charts
- **Admin dashboard** — manage users, files, invites, site settings
- **Role system** — `admin`, `mod`, `user`
- **API key auth** — use the REST API directly or via ShareX
- **Rate limiting** — built-in per-route rate limits
- **Maintenance mode** — toggle via admin panel

---

## Quick Start

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

```bash
cp .env.example .env
# Edit .env and set a strong JWT_SECRET
```

Generate a secure secret:
```bash
node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
```

### 3. Start the server

```bash
node index.js
```

The server starts on `http://localhost:3000` (or `PORT` from `.env`).

**The first user to register becomes admin automatically** — no invite code needed for the first account.

---

## Project Structure

```
pxhost/
├── index.js              # Express server entry point, trash-purge job
├── src/
│   ├── db.js             # sql.js database layer + all queries
│   ├── auth.js           # JWT auth, session middleware, 2FA pending-token helpers
│   ├── authRoutes.js     # /api/auth/* — register, login, invites, 2FA
│   ├── files.js          # /upload, /f/:slug, /raw/:slug, /api/files, trash
│   ├── urls.js           # /api/urls, /u/:slug — URL shortener + QR codes
│   ├── albums.js         # /api/albums, /a/:slug — albums + public gallery
│   ├── profile.js        # /profile/:username — public profile pages
│   └── admin.js          # /api/admin/* — admin-only endpoints, leaderboard
├── cli/
│   └── pxhost.js         # Standalone CLI (upload/shorten/invites)
├── views/
│   └── dashboard.html    # Full SPA dashboard (vanilla JS, no framework)
├── uploads/              # Uploaded files stored here (created on first run)
├── data/                 # pxhost.db stored here (created on first run)
├── .env.example
└── package.json
```

---

## API Reference

All API endpoints accept `X-Api-Key: <key>` header or session cookie (a few
self-service endpoints — Albums, Profile, 2FA, verification — are session-only
for now). This table is a quick index; **the full reference with request/response
bodies, examples, error codes, and rate limits per endpoint lives at `/docs`**
on a running instance (e.g. `http://localhost:3000/docs`).

### Auth

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/auth/register` | Register with invite code |
| POST | `/api/auth/login` | Login (returns `requires_2fa` + `pending_token` if 2FA is enabled) |
| POST | `/api/auth/2fa/login` | Complete login with `{ pending_token, code }` |
| POST | `/api/auth/2fa/setup` | Generate a TOTP secret + QR code (not yet enabled) |
| POST | `/api/auth/2fa/verify` | Confirm setup with a code, enables 2FA |
| POST | `/api/auth/2fa/disable` | Disable 2FA (requires a valid current code) |
| POST | `/api/auth/verify-email` | Confirm the 6-digit code from the verification email (`{ code }`) |
| POST | `/api/auth/resend-verification` | Send a new verification code |
| POST | `/api/auth/logout` | Logout |
| GET | `/api/auth/me` | Get current user |
| POST | `/api/auth/regenerate-key` | Generate new API key |
| PATCH | `/api/auth/profile` | Update `profile_public` or Discord embed settings (title/description/color/site name/footer/author link+icon/timestamp/image style — see `/docs`) |
| PATCH | `/api/auth/password` | Change password (requires current password); signs out other devices |
| POST | `/api/auth/forgot-password` | Email a password reset code (always returns success, doesn't reveal if the email exists) |
| POST | `/api/auth/reset-password` | Complete a reset with `{ email, code, new_password }`; signs out every device |
| GET | `/api/auth/sessions` | List your active logged-in devices |
| DELETE | `/api/auth/sessions/:id` | Revoke one of your sessions |

### Files

| Method | Path | Description |
|--------|------|-------------|
| POST | `/upload` | Upload a file (multipart) |
| GET | `/f/:slug` | View file page |
| GET | `/raw/:slug` | Serve raw file |
| GET | `/api/files` | List your files |
| DELETE | `/api/files/:slug` | Move a file to trash |
| GET | `/api/files/trash` | List your trashed files |
| POST | `/api/files/:slug/restore` | Restore a trashed file |
| DELETE | `/api/files/:slug/permanent` | Permanently delete a trashed file now |
| PATCH | `/api/files/:slug/album` | Assign/unassign a file's album (`{ album_id }`) |

**Upload fields:**
- `file` — the file (required)
- `password` — password protect the file (optional)
- `expires_at` — ISO date string for expiry (optional)
- `private` — `1` to make private (optional)

### URLs

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/urls` | Create short URL |
| GET | `/api/urls` | List your URLs |
| DELETE | `/api/urls/:slug` | Delete a URL |
| GET | `/api/urls/:slug/qr` | QR code for a short URL (data URL) |
| GET | `/u/:slug` | Redirect to destination |

### Albums

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/albums` | Create an album |
| GET | `/api/albums` | List your albums |
| GET | `/api/albums/:id` | Album detail + its files |
| PATCH | `/api/albums/:id` | Rename / toggle private |
| DELETE | `/api/albums/:id` | Delete album (files are kept, just unassigned) |
| GET | `/a/:slug` | Public gallery page |

### Profile

| Method | Path | Description |
|--------|------|-------------|
| GET | `/profile/:username` | Public gallery of a member's public files (if `profile_public`) |

### Invites

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/invites` | List your invites (includes the current referral bonus size) |
| POST | `/api/invites` | Create an invite (max 5 unused at a time for regular members) |
| DELETE | `/api/invites/:id` | Delete an invite |

### Admin (admin/mod only)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/admin/stats` | Site-wide stats |
| GET | `/api/admin/users` | List all users |
| PATCH | `/api/admin/users/:id` | Update user role/storage/domain |
| POST | `/api/admin/users/:id/ban` | Ban user |
| POST | `/api/admin/users/:id/unban` | Unban user |
| DELETE | `/api/admin/users/:id` | Delete user + their files |
| GET | `/api/admin/files` | List all files |
| DELETE | `/api/admin/files/:id` | Delete any file |
| GET | `/api/admin/invites` | List all invites |
| POST | `/api/admin/invites` | Bulk create invites |
| GET | `/api/admin/invite-tree` | Full who-invited-who tree (**admin only**) |
| GET | `/api/admin/leaderboard` | Ranks members by redeemed invites + network size |
| GET | `/api/admin/ip-bans` | List banned IPs |
| POST | `/api/admin/ip-bans` | Ban an IP (`{ ip, reason }`) |
| DELETE | `/api/admin/ip-bans/:ip` | Lift a ban |
| GET | `/api/admin/ip-logs` | Recent register/login activity + IPs with multiple accounts |
| GET | `/api/admin/audit-log` | Paginated log of admin actions — bans, deletes, role/settings changes (**admin only**) |
| GET | `/api/admin/settings` | Get site settings |
| PATCH | `/api/admin/settings` | Update site settings |
| POST | `/api/admin/settings/test-webhook` | Send a test message to the configured Discord webhook |
| GET | `/api/admin/analytics` | Analytics data |

`POST /api/admin/users/:id/ban` also accepts `{ ban_ip: true }` to ban the
target's registration IP alongside their account in one step.

---

## ShareX Setup

1. Log in and go to **ShareX Setup** in the sidebar
2. Download the `.sxcu` file
3. Open the file — ShareX imports it automatically
4. Set **Image Uploader** and **File Uploader** to `px.host`
5. Screenshots are uploaded instantly, URL copied to clipboard

---

## Deployment

### With PM2

```bash
npm install -g pm2
pm2 start index.js --name pxhost
pm2 save
pm2 startup
```

### With nginx reverse proxy

```nginx
server {
    listen 80;
    server_name yourdomain.com;

    client_max_body_size 200M;

    location / {
        proxy_pass http://localhost:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Then use Certbot for HTTPS:
```bash
certbot --nginx -d yourdomain.com
```

### Environment variables for production

```env
PORT=3000
NODE_ENV=production
JWT_SECRET=your-very-long-random-secret-here
ORIGIN=https://yourdomain.com
```

---

## Settings (via Admin Panel)

| Key | Default | Description |
|-----|---------|-------------|
| `site_name` | `px.host` | Site display name |
| `max_file_size` | `104857600` | Max upload size in bytes (100 MB) |
| `allowed_types` | `*` | Allowed MIME types (`*` or `image/*,video/*,...`) |
| `default_storage_limit` | `5368709120` | Storage limit assigned to new accounts on registration (5 GB) |
| `maintenance` | `false` | Enable maintenance mode |
| `referral_bonus_bytes` | `1073741824` | Storage bonus awarded to an inviter each time their invite is redeemed (1 GB) |
| `trash_retention_days` | `30` | Days a deleted file sits in trash before being permanently purged |
| `discord_webhook_url` | *(empty)* | Discord webhook for signup/upload notifications; leave empty to disable |
| `require_email_verification` | `true` | Block uploading and creating invites until the account's email is verified |
| `virus_scan_enabled` | `false` | Scan uploads against a ClamAV daemon before storing them |
| `virus_scan_required` | `false` | Reject uploads instead of allowing them through unscanned when ClamAV is unreachable |
| `clamav_host` / `clamav_port` | `127.0.0.1` / `3310` | Where to reach `clamd` |

Invite-only registration is not a toggle — it's always on. The first account to
register becomes admin with no invite code needed; every account after that
must register with a valid, unused invite code. Any member can generate their
own invite codes (up to 5 unused at a time) and invite others, who can invite
others in turn — and earns a storage bonus each time one is redeemed. Only
admins can view the full invite tree; the redeemed-invite leaderboard is
visible to admins and mods.

---

## Abuse Prevention

**IP bans** block *all* traffic from an IP/network. Ban one from
**Users → Ban** (with the "also ban their IP" option) or directly from
**Admin → IP Bans**. A banned IP gets a 403 on everything except the
`/api/auth/*` (excluding registration) and `/api/admin/*` routes, so a
legitimate account can still log in to appeal, and — critically — **any
request carrying a valid admin/mod session is exempt from IP bans entirely**.
This exists specifically so an admin can never accidentally lock themselves
out by banning their own IP, a shared office network, or a VPN exit node they
also use.

**IP activity log** (**Admin → IP Logs**) records every registration, login,
and failed login with IP + user agent, plus a standing view of any IPs that
have more than one account registered from them — useful for spotting
ban evasion or invite farming, with a one-click "Ban IP" action on any of
them. There's no automatic registration limit per IP anymore (there used to
be — removed since it caused too many false positives on shared networks);
this log is the visibility tool instead of a hard block.

---

## Email Verification

Every account except the founding admin gets a 6-digit code emailed on
registration. **While unverified, the account can't do anything else on the
site or API** — not just uploads and invites, but the entire dashboard,
settings, sessions, 2FA, everything. The only endpoints that stay reachable
are checking your own status, resending the code, verifying it, and logging
out; the dashboard reflects this with a dedicated "verify your email" screen
that replaces the normal UI until it's confirmed. This applies to API-key
(ShareX/CLI) requests too, not just the browser session. Codes expire after
15 minutes and lock after 5 wrong attempts, at which point a resend is
required (both `/api/auth/verify-email` and `/api/auth/resend-verification`
are separately rate-limited).

**Email delivery** goes through Gmail SMTP via `nodemailer`, configured with
`GMAIL_USER` and `GMAIL_APP_PASSWORD` in `.env` — see `.env.example` for the
2-Step-Verification + App Password setup steps. **If those aren't set, codes
are logged to the server console instead of emailed** — registration and
verification still work end-to-end, just without real email delivery, which
is convenient for local development.

Toggle the whole requirement off with `require_email_verification` in
**Settings → Access Control** — with it off, unverified accounts get full
access, same as before this was added.

---

## Custom Discord Embeds

From **Settings → Discord Embed**, each user can brand two surfaces from one
set of fields, with a live preview mimicking how Discord actually renders it:

1. **The link-preview card** Discord shows when their `/f/SLUG` file link gets
   pasted in a chat — driven by `og:title`, `og:description`, `og:site_name`,
   and a `theme-color` meta tag on the file's page.
2. **The site's Discord notification feed**, if an admin has a webhook
   configured (see below) — their uploads and join announcements post as a
   real Discord embed object (not plain text) styled the same way.

| Field | Affects | Notes |
|---|---|---|
| Title / Description | Both | Supports `{filename}`, `{size}`, `{uploader}` placeholders |
| Color | Both | `#rrggbb` hex; sets the embed's colored left border |
| Random color | Both | Ignores the color field, picks a fresh one every render ("rainbow" effect) |
| Site name | Both | Link-preview provider line / notification author name |
| Footer text | Notification only | No OG equivalent for a link-preview footer |
| Author link URL / icon URL | Notification only | Makes the author line clickable with an optional small icon |
| Show timestamp | Notification only | |
| Upload image style | Notification only | Small thumbnail (top-right) or large full-width image |

All fields are optional free text from an untrusted user, so they're
HTML-escaped wherever rendered and validated server-side (color must be
`#rrggbb`; author URL/icon must be `http(s)`; text fields are length-capped).
Turned off by default per account — falls back to plain `px.host` branding
until a user opts in. Full field list and validation rules: `/docs`.

---

## Account Security

**Password change** (Settings → Change Password) requires the current password
and signs every *other* logged-in device out — the session that made the
change is left alone.

**Forgot password** is a 6-digit-code flow, same shape as email verification:
`POST /api/auth/forgot-password { email }` always returns the same generic
success message regardless of whether the email is registered (no account
enumeration), and only actually sends a code if it is. `POST
/api/auth/reset-password { email, code, new_password }` completes it — codes
expire after 30 minutes, lock after 5 wrong attempts, and a successful reset
signs out *every* session on the account (there's no "current session" to
preserve in this flow, unlike the logged-in change-password path).

**Active sessions** (Settings → Active Sessions) lists every device with a
live session — IP, user agent, when it was created — with a revoke button
per row, so you can kick a device you don't recognize without changing your
password.

**Admin audit log** (Admin → Audit Log, admin-only) records who did what:
user bans/unbans/deletes/role changes, file deletes, settings changes, and
IP bans, each with the acting admin, target, and a detail string. This is
separate from the IP activity log, which only covers member-facing
registration/login events, not staff actions.

**`JWT_SECRET`** is required in production. If it's unset (or still the
placeholder default) and `NODE_ENV=production`, the server refuses to boot —
running with the default means anyone can forge a valid session for any
user. Outside production it just prints a loud warning so local dev still
works without extra setup.

---

## Virus Scanning

Optional [ClamAV](https://www.clamav.net/) integration scans uploads before
they're stored. This project only *connects* to a `clamd` daemon — install
and run ClamAV yourself (`clamd` must be reachable at `clamav_host`:`clamav_port`,
default `127.0.0.1:3310`), then enable it in **Settings → Virus Scanning**.

- **Scan uploads with ClamAV** — off by default; when on, every upload is
  scanned via a TCP connection to `clamd` (not a local binary — this works
  the same way regardless of host OS)
- **Required** — off by default. If ClamAV is unreachable when this is off,
  uploads go through unscanned (fail-open, so a down scanner doesn't take the
  whole site offline). Turn it on to fail closed instead: uploads are
  rejected with 503 if the scanner can't be reached
- An infected file is deleted immediately and the upload rejected with the
  detected virus name(s)

---

## Two-Factor Authentication

2FA is opt-in per account, from **Settings → Two-Factor Authentication**:

1. Click **Enable 2FA** — the server generates a TOTP secret and returns a QR code
2. Scan it with an authenticator app (Google Authenticator, Authy, 1Password, etc.)
3. Enter the 6-digit code to confirm — 2FA is now required at login

With 2FA enabled, `POST /api/auth/login` returns `{ requires_2fa: true, pending_token }`
instead of a session; exchange that plus a fresh code via `POST /api/auth/2fa/login`
to complete sign-in. Disabling 2FA requires a valid current code.

---

## CLI

A dependency-free CLI ships in `cli/pxhost.js` (uses Node's built-in `fetch`/`FormData`, Node 18+):

```bash
export PXHOST_URL=https://your-host
export PXHOST_API_KEY=px-xxxxxxxx

node cli/pxhost.js upload ./screenshot.png
node cli/pxhost.js shorten https://example.com/some/long/link --slug=mylink
node cli/pxhost.js invites
node cli/pxhost.js invites create --days=7
```

Or install it as a global `pxhost` command via `npm link`.

---

## Tech Stack

- **Runtime:** Node.js
- **Framework:** Express
- **Database:** SQLite via sql.js (file-persisted, zero native deps)
- **Auth:** JWT + httpOnly cookies, TOTP 2FA via `otplib`
- **File handling:** Multer
- **QR codes:** `qrcode`
- **Frontend:** Vanilla JS SPA (no build step)
