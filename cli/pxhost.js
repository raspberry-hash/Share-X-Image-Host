#!/usr/bin/env node
// Minimal CLI for the px.host API. Uses only Node's built-in fetch/FormData/Blob
// (Node 18+) — no extra dependencies.
const fs = require('fs');
const path = require('path');

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (const arg of argv) {
    if (arg.startsWith('--')) {
      const [key, ...rest] = arg.slice(2).split('=');
      flags[key] = rest.length ? rest.join('=') : true;
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function config(flags) {
  const baseUrl = flags.url || process.env.PXHOST_URL || 'http://localhost:3000';
  const apiKey = flags.key || process.env.PXHOST_API_KEY;
  if (!apiKey) {
    console.error('Missing API key. Pass --key=px-... or set PXHOST_API_KEY.');
    process.exitCode = 1;
    return null;
  }
  return { baseUrl: baseUrl.replace(/\/$/, ''), apiKey };
}

async function api(cfg, method, urlPath, { json, form } = {}) {
  const headers = { 'X-Api-Key': cfg.apiKey };
  let body;
  if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;

  const res = await fetch(cfg.baseUrl + urlPath, { method, headers, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

async function cmdUpload(cfg, filePath, flags) {
  if (!filePath) throw new Error('Usage: pxhost upload <file> [--private] [--password=x] [--expires=N days]');
  const buf = fs.readFileSync(filePath);
  const form = new FormData();
  form.append('file', new Blob([buf]), path.basename(filePath));
  if (flags.private) form.append('private', '1');
  if (flags.password) form.append('password', flags.password);
  if (flags.expires) form.append('expires_at', new Date(Date.now() + parseInt(flags.expires) * 86400000).toISOString());

  const data = await api(cfg, 'POST', '/upload', { form });
  console.log(data.url);
}

async function cmdShorten(cfg, destination, flags) {
  if (!destination) throw new Error('Usage: pxhost shorten <url> [--slug=custom] [--days=N]');
  const data = await api(cfg, 'POST', '/api/urls', {
    json: { destination, custom_slug: flags.slug, expires_in_days: flags.days },
  });
  console.log(data.short_url);
}

async function cmdInvitesList(cfg) {
  const data = await api(cfg, 'GET', '/api/invites');
  if (!data.invites.length) return console.log('No invites yet.');
  for (const i of data.invites) {
    const status = i.used_by ? `used by ${i.used_by_name}` : 'unused';
    console.log(`${i.code}  (${status})`);
  }
}

async function cmdInvitesCreate(cfg, flags) {
  const data = await api(cfg, 'POST', '/api/invites', { json: { expires_in_days: flags.days } });
  console.log(data.invite.code);
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  const { positional, flags } = parseArgs(rest);

  if (cmd === undefined || cmd === 'help' || cmd === '--help') {
    console.log(`px.host CLI

Usage:
  pxhost upload <file> [--private] [--password=x] [--expires=N]
  pxhost shorten <url> [--slug=custom] [--days=N]
  pxhost invites [list]
  pxhost invites create [--days=N]

Config (flags override env vars):
  --url=https://your-host   or PXHOST_URL
  --key=px-xxxxxxxx         or PXHOST_API_KEY`);
    return;
  }

  const cfg = config(flags);
  if (!cfg) return; // missing API key — config() already reported it

  try {
    switch (cmd) {
      case 'upload':  return await cmdUpload(cfg, positional[0], flags);
      case 'shorten': return await cmdShorten(cfg, positional[0], flags);
      case 'invites':
        if (positional[0] === 'create') return await cmdInvitesCreate(cfg, flags);
        return await cmdInvitesList(cfg);
      default:
        console.error(`Unknown command: ${cmd}. Run "pxhost help" for usage.`);
        process.exitCode = 1;
    }
  } catch (err) {
    console.error('Error:', err.message);
    process.exitCode = 1;
  }
}

main();
