const NodeClam = require('clamscan');

let warnedUnavailable = false;

// Lazily builds a clamscan instance configured for TCP-only mode — no local
// clamscan/clamdscan *binary* involved, just a socket connection to a clamd
// daemon at host:port. This is deliberate: the clamscan package's shell-out
// methods aren't supported on Windows at all, and requiring a specific local
// binary path would make this brittle across deployments generally. Not
// cached across calls (settings can change, and a down clamd should be
// retried on the next upload rather than staying "unavailable" forever).
async function getScanner() {
  const { settings } = require('./db');
  const host = settings.get('clamav_host') || '127.0.0.1';
  const port = parseInt(settings.get('clamav_port') || '3310');
  try {
    return await new NodeClam().init({
      removeInfected: false,
      clamscan: { active: false },
      clamdscan: { host, port, active: true, localFallback: false, timeout: 60000 },
      preference: 'clamdscan',
    });
  } catch (err) {
    if (!warnedUnavailable) {
      console.warn(`[virusScan] ClamAV not reachable at ${host}:${port} — uploads will not be scanned until it is. (${err.message})`);
      warnedUnavailable = true;
    }
    return null;
  }
}

// Never throws. Callers decide what "unscanned" means via the
// virus_scan_required setting (fail-open vs fail-closed).
async function scanFile(filePath) {
  const scanner = await getScanner();
  if (!scanner) return { scanned: false, infected: false, viruses: [], error: 'Scanner unavailable' };
  try {
    const { isInfected, viruses } = await scanner.isInfected(filePath);
    return { scanned: true, infected: !!isInfected, viruses: viruses || [], error: null };
  } catch (err) {
    return { scanned: false, infected: false, viruses: [], error: err.message };
  }
}

module.exports = { scanFile };
