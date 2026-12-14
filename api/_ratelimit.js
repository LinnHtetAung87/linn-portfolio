'use strict';
// Best-effort per-IP password limiter: 10 failures / 15 min (fixed
// window from first failure) -> HTTP 429 until expiry; success clears.
// In-memory per function instance: resets on cold start, not shared.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;
const failures = new Map(); // ip -> { count, resetAt }

function clientIp(req) {
  const h = (req && req.headers) || {};
  // x-real-ip is set by Vercel to the connecting IP; x-forwarded-for's
  // first entry can be client-supplied, so it is only a fallback.
  if (typeof h['x-real-ip'] === 'string' && h['x-real-ip'].trim()) {
    return h['x-real-ip'].trim().slice(0, 64);
  }
  if (typeof h['x-forwarded-for'] === 'string' && h['x-forwarded-for'].trim()) {
    return h['x-forwarded-for'].split(',')[0].trim().slice(0, 64);
  }
  return (req && req.socket && req.socket.remoteAddress) || 'unknown';
}

function prune(now) {
  if (failures.size < 1000) return;
  for (const [ip, e] of failures) if (e.resetAt <= now) failures.delete(ip);
  while (failures.size >= 5000) failures.delete(failures.keys().next().value);
}

// Seconds until the caller may retry, or 0 if not rate-limited.
function retryAfterSeconds(req) {
  const ip = clientIp(req);
  const e = failures.get(ip);
  if (!e) return 0;
  const now = Date.now();
  if (e.resetAt <= now) { failures.delete(ip); return 0; }
  return e.count >= MAX_FAILURES
    ? Math.max(1, Math.ceil((e.resetAt - now) / 1000)) : 0;
}

function recordFailure(req) {
  const now = Date.now();
  prune(now);
  const ip = clientIp(req);
  let e = failures.get(ip);
  if (!e || e.resetAt <= now) {
    e = { count: 0, resetAt: now + WINDOW_MS };
    failures.set(ip, e);
  }
  e.count += 1;
}

function recordSuccess(req) {
  failures.delete(clientIp(req));
}

module.exports = { retryAfterSeconds, recordFailure, recordSuccess, MAX_FAILURES, WINDOW_MS };
