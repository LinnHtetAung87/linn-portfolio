'use strict';
const crypto = require('crypto');
const { Pool } = require('pg');
const rateLimit = require('./_ratelimit');
let pool;
function getPool() {
  if (pool) return pool;
  const cs = process.env.DATABASE_URL;
  if (!cs) return null;
  pool = new Pool({ connectionString: cs, max: 3,
    ssl: /neon\.tech/i.test(cs) ? { rejectUnauthorized: false } : undefined });
  pool.on('error', () => {}); return pool;
}
const send = (res, b, status) => { res.statusCode = status || 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store'); res.end(JSON.stringify(b)); };
const ok = (id, d) => ({ jsonrpc: '2.0', id,
  result: { content: [{ type: 'text', text: JSON.stringify(d, null, 2) }] } });
const err = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
function pwOk(req) {
  const exp = process.env.ADMIN_PASSWORD;
  const given = req.headers && req.headers['x-admin-password'];
  if (!exp || typeof given !== 'string') return false;
  const h = (s) => crypto.createHash('sha256').update(s).digest();
  return crypto.timingSafeEqual(h(given), h(exp));
}
const str = { type: 'string' };
const tool = (name, description, properties, required) =>
  ({ name, description, inputSchema: { type: 'object', properties, required } });
const WRITE = new Set(['update_about', 'add_project', 'remove_project', 'update_contact', 'update_availability']);
const TOOLS = [
  ['get_projects', 'Projects.'], ['get_education', 'Education.'],
  ['get_skills', 'Skills.'], ['get_contact', 'Public phone/email/buttons.'],
  ['get_resume_summary', 'Resume summary.'], ['get_design', 'Design settings.'],
].map(([name, description]) => ({ name, description,
  inputSchema: { type: 'object', properties: {} } })).concat([
  tool('update_about', 'Replace About (admin).', { about: str }, ['about']),
  tool('add_project', 'Append project (admin); tags array/comma-string, category default "fullstack".',
    { title: str, description: str, link: str,
      tags: { type: ['array', 'string'], items: str }, category: str },
    ['title', 'description', 'link']),
  tool('remove_project', 'Remove by exact title, case-insensitive (admin).', { title: str }, ['title']),
  tool('update_contact', 'Update phone/email (admin).', { phone: str, email: str }, []),
  tool('search_projects', 'Search saved projects by title, description, tag or category text.',
    { query: str }, ['query']),
  tool('update_availability', 'Set hero availability badge text (admin); empty string hides it.',
    { availability: str }, ['availability']),
]);
async function readBody(req) {
  if (req.body !== undefined && req.body !== null && req.body !== '') {
    return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  }
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > 65536) throw new Error('too large'); chunks.push(c); }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}
function callTool(c, name, a) {
  const arr = (v) => (Array.isArray(v) ? v : []);
  switch (name) {
    case 'get_projects': return { projects: arr(c.projects).map((p) => ({
      title: p.title, description: p.description, link: p.link,
      tags: p.tags, category: p.category, hasImage: !!p.image })) };
    case 'get_education': return { education: arr(c.education) };
    case 'get_skills': return { skills: c.skills || {} };
    case 'get_contact': return { phone: c.phone || null, email: c.email || null, buttons: arr(c.buttons) };
    case 'get_resume_summary': { const r = c.resume || {};
      return { role: r.role || null, profile: r.profile || null, experience: arr(r.experience),
        additional: arr(r.additional), stats: arr(c.stats), typedPhrases: arr(c.typedPhrases) }; }
    case 'get_design': return { design: c.design || {} };
    case 'search_projects': {
      const q = a && typeof a.query === 'string' ? a.query.trim().toLowerCase() : '';
      if (!q) throw { code: -32602, message: 'query is required' };
      const hits = arr(c.projects).filter((p) => p && [p.title, p.description,
        p.category, ...(Array.isArray(p.tags) ? p.tags : [])]
        .join(' ').toLowerCase().includes(q));
      return { query: q, count: hits.length, projects: hits.map((p) => ({
        title: p.title, description: p.description, link: p.link,
        tags: p.tags, category: p.category })) };
    }
  }
}
const bad = (m) => { throw { code: -32602, message: m }; };
function clean(v, max, label) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s || s.length > max) bad(`${label} required (max ${max})`);
  return s;
}
const sameTitle = (p, t) => p && typeof p.title === 'string' &&
  p.title.trim().toLowerCase() === t.toLowerCase();
function writeTool(c, name, a) { // mutates c, validating first
  if (name === 'update_about') { c.about = clean(a.about, 5000, 'about');
    return { ok: true, about: c.about }; }
  if (name === 'update_availability') {
    if (typeof a.availability !== 'string' || a.availability.trim().length > 120) {
      bad('availability required (max 120, empty hides badge)');
    }
    if (!c.site || typeof c.site !== 'object') c.site = {};
    c.site.availability = a.availability.trim();
    return { ok: true, availability: c.site.availability };
  }
  if (name === 'update_contact') {
    if (a.phone === undefined && a.email === undefined) bad('supply phone and/or email');
    const phone = a.phone === undefined ? undefined : clean(a.phone, 30, 'phone');
    const email = a.email === undefined ? undefined : clean(a.email, 254, 'email');
    if (phone !== undefined && !/^\+?[\d\s()-]+$/.test(phone)) bad('phone invalid');
    if (email !== undefined && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) bad('email invalid');
    if (phone !== undefined) c.phone = phone;
    if (email !== undefined) c.email = email;
    return { ok: true, phone: c.phone || null, email: c.email || null };
  }
  if (!Array.isArray(c.projects) || !c.projects.length) bad('no saved projects; save via /admin.html first');
  if (name === 'remove_project') {
    const title = clean(a.title, 200, 'title');
    const kept = c.projects.filter((p) => !sameTitle(p, title));
    if (kept.length === c.projects.length) bad('project not found: ' + title);
    const removed = c.projects.length - kept.length;
    c.projects = kept;
    const out = { ok: true, removed, title, projects: kept.length };
    if (!kept.length) out.warning = 'list empty; site shows static defaults';
    return out;
  }
  const p = { title: clean(a.title, 200, 'title'),
    description: clean(a.description, 2000, 'description'),
    link: clean(a.link, 2000, 'link'), tags: [],
    category: a.category === undefined ? 'fullstack' : clean(a.category, 100, 'category') };
  let url;
  try { url = new URL(p.link); } catch (_) { bad('link must be http(s) URL'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') bad('link must be http(s) URL');
  if (c.projects.some((x) => sameTitle(x, p.title))) bad('title exists: ' + p.title);
  if (Array.isArray(a.tags)) p.tags = a.tags;
  else if (typeof a.tags === 'string') p.tags = a.tags.split(',');
  else if (a.tags !== undefined) bad('tags must be array or comma-string');
  p.tags = p.tags.map((t) => (typeof t === 'string' ? t.trim() : '')).filter(Boolean).slice(0, 20);
  if (p.tags.some((t) => t.length > 50)) bad('each tag max 50 chars');
  c.projects.push(p);
  return { ok: true, project: p, projects: c.projects.length };
}
module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return send(res, err(null, -32600, 'POST only'));
  let body;
  try { body = await readBody(req); } catch (_) { return send(res, err(null, -32700, 'Parse error')); }
  const id = body && body.id !== undefined ? body.id : null;
  try {
    if (body.method === 'tools/list') return send(res, { jsonrpc: '2.0', id, result: { tools: TOOLS } });
    if (body.method !== 'tools/call') return send(res, err(id, -32601, 'Unknown method'));
    const params = body.params || {}, name = params.name;
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    if (!TOOLS.some((t) => t.name === name)) return send(res, err(id, -32601, 'Unknown tool: ' + name));
    if (WRITE.has(name)) {
      if (!process.env.ADMIN_PASSWORD) return send(res, err(id, -32000, 'not configured'));
      const retryAfter = rateLimit.retryAfterSeconds(req);
      if (retryAfter > 0) {
        res.setHeader('Retry-After', String(retryAfter));
        return send(res, err(id, -32029, 'too many failed attempts; try again later'), 429);
      }
      if (!pwOk(req)) {
        rateLimit.recordFailure(req);
        return send(res, err(id, -32001, 'unauthorized: x-admin-password header required'));
      }
      rateLimit.recordSuccess(req);
    }
    const db = getPool();
    if (!db) return send(res, err(id, -32000, 'not configured'));
    await db.query('CREATE TABLE IF NOT EXISTS portfolio_content (id int PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
    const r = await db.query('SELECT data FROM portfolio_content WHERE id = 1');
    const content = r.rows.length && r.rows[0].data &&
      typeof r.rows[0].data === 'object' ? r.rows[0].data : {};
    if (!WRITE.has(name)) return send(res, ok(id, callTool(content, name, args)));
    const result = writeTool(content, name, args);
    const serialized = JSON.stringify(content);
    if (Buffer.byteLength(serialized, 'utf8') >= 2 * 1024 * 1024) bad('content too large');
    await db.query('INSERT INTO portfolio_content (id, data, updated_at) VALUES (1, $1::jsonb, now()) ' +
      'ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()', [serialized]);
    return send(res, ok(id, result));
  } catch (e) {
    if (e && e.code && String(e.code).startsWith('-')) return send(res, err(id, e.code, e.message));
    console.error('mcp error', e && e.code ? e.code : 'unknown');
    return send(res, err(id, -32000, 'server error'));
  }
};
