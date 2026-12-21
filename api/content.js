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



// One-time idempotent migration (2026-12-21): Linn Go Shop is project 24.
// Saved DB content overrides the static fallback, so on GET this adds the
// Go Shop project and updates the 23/532 counts to 24/544 in place, then
// persists. Safe to run repeatedly; remove after it has run in production.
function migrateGoShop(data) {
  if (!data || typeof data !== "object" || !Array.isArray(data.projects)) {
    return false;
  }
  let changed = false;
  const hasShop = data.projects.some(function (x) {
    return x && typeof x.link === "string" &&
      x.link.indexOf("linn-go-shop.vercel.app") !== -1;
  });
  if (!hasShop) {
    data.projects.push({
      title: "MAISON LINN \u2014 Linn Go Shop",
      link: "https://linn-go-shop.vercel.app",
      category: "fullstack mcp",
      tags: ["Go", "E-commerce", "MCP"],
      description: "Luxury-style demo e-commerce store built in Go " +
        "(standard library only) under my own MAISON LINN brand (not " +
        "affiliated with any luxury house): 24 demo products across " +
        "jewellery, watches, accessories and fragrance, " +
        "search/filter/sort, cart, wishlist, promo codes and demo " +
        "checkout \u2014 no real money or delivery. English/Burmese " +
        "interface and admin panel. MCP server (12 tools).",
    });
    changed = true;
  }
  function fixText(v) {
    if (typeof v !== "string") return v;
    const out = v
      .replace(/Twenty-three/g, "Twenty-four")
      .replace(/23 live personal projects \(532 MCP tools/g,
        "24 live personal projects (544 MCP tools")
      .replace(/all 23 of my projects' MCP servers \u2014 532 tools/g,
        "all 24 of my projects' MCP servers \u2014 544 tools");
    if (out !== v) changed = true;
    return out;
  }
  if (Array.isArray(data.stats)) {
    data.stats.forEach(function (st) {
      if (!st) return;
      if (st.label === "live apps deployed" && st.value !== "24") {
        st.value = "24"; changed = true;
      }
      if (st.label === "MCP tools shipped" && st.value !== "544") {
        st.value = "544"; changed = true;
      }
    });
  }
  if (data.site && Array.isArray(data.site.aboutMore)) {
    data.site.aboutMore = data.site.aboutMore.map(fixText);
  }
  if (typeof data.about === "string") data.about = fixText(data.about);
  if (data.resume && typeof data.resume.profile === "string") {
    data.resume.profile = fixText(data.resume.profile);
  }
  data.projects.forEach(function (x) {
    if (x && typeof x.description === "string") {
      x.description = fixText(x.description);
    }
  });
  return changed;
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
      const data = result.rows.length ? result.rows[0].data : {};
      const obj = data && typeof data === "object" ? data : {};
      if (migrateGoShop(obj)) {
        await db.query(
          "INSERT INTO portfolio_content (id, data, updated_at) VALUES (1, $1::jsonb, now()) " +
            "ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
          [JSON.stringify(obj)]
        );
      }
      return sendJson(res, 200, obj);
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
