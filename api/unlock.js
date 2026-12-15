"use strict";
// Password-lock gate verifier for Linn's apps. POST {password} only.
// Compares timing-safely against ADMIN_PASSWORD; never logs the password.
const crypto = require("crypto");

const WINDOW_MS = 60 * 1000;
const MAX_PER_WINDOW = 20;
const hits = new Map();

function clientIp(req) {
  const h = (req && req.headers) || {};
  if (typeof h["x-real-ip"] === "string" && h["x-real-ip"].trim()) return h["x-real-ip"].trim().slice(0, 64);
  if (typeof h["x-forwarded-for"] === "string" && h["x-forwarded-for"].trim()) return h["x-forwarded-for"].split(",")[0].trim().slice(0, 64);
  return (req && req.socket && req.socket.remoteAddress) || "unknown";
}

function rateLimited(req) {
  const now = Date.now();
  const ip = clientIp(req);
  let e = hits.get(ip);
  if (!e || e.resetAt <= now) { e = { count: 0, resetAt: now + WINDOW_MS }; hits.set(ip, e); }
  e.count += 1;
  if (hits.size > 5000) {
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    while (hits.size >= 5000) hits.delete(hits.keys().next().value);
  }
  return e.count > MAX_PER_WINDOW;
}

function cors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
}

function sendJson(res, status, body) {
  cors(res);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  if (req.body !== undefined && req.body !== null && req.body !== "") {
    if (typeof req.body === "string") { try { return JSON.parse(req.body); } catch { return null; } }
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) return null;
    chunks.push(chunk);
  }
  if (size === 0) return null;
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
}

module.exports = async function handler(req, res) {
  if (req.method === "OPTIONS") { cors(res); res.statusCode = 204; res.end(); return; }
  if (req.method !== "POST") { sendJson(res, 405, { ok: false, error: "method_not_allowed" }); return; }
  if (rateLimited(req)) { sendJson(res, 429, { ok: false, error: "rate_limited" }); return; }
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) { sendJson(res, 503, { ok: false, error: "not_configured" }); return; }
  const body = await readBody(req);
  const given = body && typeof body.password === "string" ? body.password : "";
  const givenHash = crypto.createHash("sha256").update(given).digest();
  const expectedHash = crypto.createHash("sha256").update(expected).digest();
  if (!given || !crypto.timingSafeEqual(givenHash, expectedHash)) {
    sendJson(res, 401, { ok: false, error: "wrong_password" });
    return;
  }
  sendJson(res, 200, { ok: true });
};
