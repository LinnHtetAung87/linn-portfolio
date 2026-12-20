// Portfolio content API — GET returns saved overrides, POST (admin) upserts them.
// Storage: single-row JSONB table in Postgres (Neon). Static defaults in
// index.html remain the fallback whenever this returns {} or errors.
"use strict";

const crypto = require("crypto");
const { Pool } = require("pg");
const rateLimit = require("./_ratelimit");

// 2MB: content may carry downscaled data-URL images (profile + projects).
const MAX_BODY_BYTES = 2 * 1024 * 1024;

let pool = null;

function getPool() {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return null;
  const isNeon = /neon\.tech/i.test(connectionString);
  pool = new Pool({
    connectionString,
    ssl: isNeon ? { rejectUnauthorized: false } : undefined,
    max: 3,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 10000,
  });
  // Avoid an idle-client error crashing the function instance.
  pool.on("error", () => {});
  return pool;
}

async function ensureTable(db) {
  await db.query(
    "CREATE TABLE IF NOT EXISTS portfolio_content (" +
      "id int PRIMARY KEY, " +
      "data jsonb NOT NULL, " +
      "updated_at timestamptz NOT NULL DEFAULT now())"
  );
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function passwordOk(req) {
  const expected = process.env.ADMIN_PASSWORD;
  if (!expected) return false;
  const given = req.headers["x-admin-password"];
  if (typeof given !== "string") return false;
  // Hash both sides first so the compare cannot leak the password length.
  const givenHash = crypto.createHash("sha256").update(given).digest();
  const expectedHash = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(givenHash, expectedHash);
}

async function readBody(req) {
  // Vercel may pre-parse JSON bodies; fall back to reading the raw stream.
  if (req.body !== undefined && req.body !== null && req.body !== "") {
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(chunk);
  }
  if (size === 0) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}


// One-time idempotent migration (2026-12-20): add Linn Go Weather as
// project 23 and update counts 22/503 -> 23/511 in saved DB content,
// which overrides the static fallback. Safe to run repeatedly; remove
// in a follow-up deploy once it has run.
async function migrateGoWeather(db, data) {
  try {
    if (!data || typeof data !== "object" || !Array.isArray(data.projects)) return data;
    const has = data.projects.some((x) => x && x.title === "Linn Go Weather");
    const stale = JSON.stringify(data).includes("503") || JSON.stringify(data).includes("Twenty-two");
    if (has && !stale) return data;
    const next = JSON.parse(JSON.stringify(data));
    if (!has) {
      next.projects.push({
        title: "Linn Go Weather",
        link: "https://linn-go-weather.vercel.app",
        tags: ["Go", "Open-Meteo", "MCP"],
        category: "fullstack mcp",
        description: "Weather application built in Go (standard library only): live current conditions, hourly chart, 7-day forecast, city search, favourites, \u00b0C/\u00b0F and English/Burmese labels \u2014 live Open-Meteo data. MCP server (8 tools).",
      });
    }
    const fix = (v) => {
      if (typeof v === "string") {
        return v
          .replace(/Twenty-two/g, "Twenty-three")
          .replace(/22 live personal projects \(503 MCP tools/g, "23 live personal projects (511 MCP tools")
          .replace(/all 22 of my projects' MCP servers \u2014 503 tools/g, "all 23 of my projects' MCP servers \u2014 511 tools");
      }
      if (Array.isArray(v)) return v.map(fix);
      if (v && typeof v === "object") {
        for (const k of Object.keys(v)) v[k] = fix(v[k]);
      }
      return v;
    };
    fix(next);
    if (Array.isArray(next.stats)) {
      for (const st of next.stats) {
        if (st && st.label === "live apps deployed") st.value = "23";
        if (st && st.label === "MCP tools shipped") st.value = "511";
      }
    }
    await db.query(
      "INSERT INTO portfolio_content (id, data, updated_at) VALUES (1, $1::jsonb, now()) " +
        "ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
      [JSON.stringify(next)]
    );
    return next;
  } catch {
    return data;
  }
}

module.exports = async function handler(req, res) {
  const db = getPool();
  if (!db) return sendJson(res, 503, { error: "not configured" });

  try {
    if (req.method === "GET") {
      await ensureTable(db);
      const result = await db.query(
        "SELECT data FROM portfolio_content WHERE id = 1"
      );
      const raw = result.rows.length ? result.rows[0].data : {};
      const data = await migrateGoWeather(db, raw);
      return sendJson(res, 200, data && typeof data === "object" ? data : {});
    }

    if (req.method === "POST") {
      if (!process.env.ADMIN_PASSWORD) {
        return sendJson(res, 503, { error: "not configured" });
      }
      const retryAfter = rateLimit.retryAfterSeconds(req);
      if (retryAfter > 0) {
        res.setHeader("Retry-After", String(retryAfter));
        return sendJson(res, 429, { error: "too many failed attempts; try again later" });
      }
      if (!passwordOk(req)) {
        rateLimit.recordFailure(req);
        return sendJson(res, 401, { error: "unauthorized" });
      }
      rateLimit.recordSuccess(req);
      const declared = parseInt(req.headers["content-length"] || "0", 10);
      if (declared > MAX_BODY_BYTES) {
        return sendJson(res, 413, { error: "too large" });
      }
      const body = await readBody(req);
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        return sendJson(res, 400, { error: "invalid body" });
      }
      const serialized = JSON.stringify(body);
      if (Buffer.byteLength(serialized, "utf8") >= MAX_BODY_BYTES) {
        return sendJson(res, 413, { error: "too large" });
      }
      await ensureTable(db);
      await db.query(
        "INSERT INTO portfolio_content (id, data, updated_at) VALUES (1, $1::jsonb, now()) " +
          "ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
        [serialized]
      );
      return sendJson(res, 200, { ok: true });
    }

    res.setHeader("Allow", "GET, POST");
    return sendJson(res, 405, { error: "method not allowed" });
  } catch (err) {
    // Never leak connection details; log only the error class server-side.
    console.error("content api error:", err && err.code ? err.code : "unknown");
    return sendJson(res, 500, { error: "server error" });
  }
};
