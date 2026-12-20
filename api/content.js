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

// One-time migration (2026-12-20): add Next.js AI Chatbot as the 22nd
// project and update counts 21/495 -> 22/503 in the saved content, so the
// admin-editable DB matches the static fallback. Idempotent: it only runs
// while the chatbot project is absent; admin edits afterwards are kept.
// This block is removed in a follow-up deploy once it has run.
async function migrateChatbot(db, data) {
  if (!data || typeof data !== "object" || !Array.isArray(data.projects)) return data;
  if (data.projects.some((p) => p && p.title === "Next.js AI Chatbot")) return data;
  data.projects.push({
    title: "Next.js AI Chatbot",
    description:
      "AI chatbot with email/password accounts, persistent chat history in Postgres, file uploads and document blocks — replies from free OpenRouter models with a free Google Gemini fallback (free tiers have daily limits). MCP server (8 tools).",
    link: "https://nextjs-ai-chatbot-eight-psi-46.vercel.app",
    tags: ["Next.js", "TypeScript", "NextAuth", "Postgres", "MCP"],
    category: "ai fullstack mcp",
  });
  if (Array.isArray(data.stats)) {
    data.stats = data.stats.map((s) => {
      if (s && s.label === "live apps deployed") return { ...s, value: "22" };
      if (s && s.label === "MCP tools shipped") return { ...s, value: "503" };
      return s;
    });
  }
  if (data.site && Array.isArray(data.site.aboutMore)) {
    data.site.aboutMore = data.site.aboutMore.map((t) =>
      typeof t === "string" ? t.replace("Twenty-one of my personal apps", "Twenty-two of my personal apps") : t
    );
  }
  data.projects = data.projects.map((p) =>
    p && p.title === "AI Dashboard"
      ? { ...p, description: "One dashboard over all 22 of my projects' MCP servers — 503 tools, live health checks and a JSON error log." }
      : p
  );
  if (data.resume && typeof data.resume.profile === "string") {
    data.resume.profile = data.resume.profile.replace(
      "21 live personal projects",
      "22 live personal projects (503 MCP tools across them)"
    );
  }
  await db.query(
    "INSERT INTO portfolio_content (id, data, updated_at) VALUES (1, $1::jsonb, now()) " +
      "ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()",
    [JSON.stringify(data)]
  );
  return data;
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
      let data = result.rows.length ? result.rows[0].data : {};
      data = await migrateChatbot(db, data);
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
