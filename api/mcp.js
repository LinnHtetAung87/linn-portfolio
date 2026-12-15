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
const WRITE = new Set(['update_about', 'add_project', 'remove_project', 'update_contact', 'update_availability',
  'update_project', 'reorder_project', 'set_featured_project', 'update_typed_phrases']);
// Admin-gated but read-only (not persisted back).
const GATED = new Set([...WRITE, 'get_content_health']);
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
  tool('update_project', 'Update fields of a project by exact title (admin); only supplied fields change. newTitle renames.',
    { title: str, newTitle: str, description: str, link: str,
      tags: { type: ['array', 'string'], items: str }, category: str }, ['title']),
  tool('reorder_project', 'Move a project by exact title (admin): position is 1-based target, or direction up/down.',
    { title: str, position: { type: 'integer' },
      direction: { type: 'string', enum: ['up', 'down'] } }, ['title']),
  tool('get_featured_projects', 'Featured (starred) projects only, in display order.'),
  tool('set_featured_project', 'Star/unstar a project as featured by exact title (admin).',
    { title: str, featured: { type: 'boolean' } }, ['title', 'featured']),
  tool('get_tag_cloud', 'Tag and category usage counts across saved projects, most used first.'),
  tool('get_content_health', 'Content audit (admin): project count, missing image/link/tags/short descriptions, duplicate titles, category counts, empty sections, health score.',
    {}, []),
  tool('get_timeline', 'Chronological timeline merging education and resume experience entries (title, organisation, period text, kind), newest period first where a year is present.'),
  tool('get_resume_text', 'Plain-text resume built from saved content: role, profile, contact, experience, education, skills and featured projects. Ready to paste into an application form.'),
  tool('update_typed_phrases', 'Replace hero typed phrases (admin): phrases array or comma/newline string, 1-10 phrases, each max 80 chars.',
    { phrases: { type: ['array', 'string'], items: str } }, ['phrases']),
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
      tags: p.tags, category: p.category, featured: p.featured === true, hasImage: !!p.image })) };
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
        tags: p.tags, category: p.category, featured: p.featured === true })) };
    }
    case 'get_featured_projects': {
      const featured = arr(c.projects).filter((p) => p && p.featured === true);
      return { count: featured.length, projects: featured.map((p) => ({
        title: p.title, description: p.description, link: p.link,
        tags: p.tags, category: p.category, featured: true })) };
    }
    case 'get_tag_cloud': {
      const tags = {}; const categories = {};
      arr(c.projects).forEach((p) => {
        (Array.isArray(p && p.tags) ? p.tags : []).forEach((t) => {
          const k = String(t).trim(); if (k) tags[k] = (tags[k] || 0) + 1;
        });
        String((p && p.category) || '').split(/\s+/).filter(Boolean)
          .forEach((cat) => { categories[cat] = (categories[cat] || 0) + 1; });
      });
      const sorted = (o) => Object.entries(o)
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
      return { projects: arr(c.projects).length, tags: sorted(tags), categories: sorted(categories) };
    }

    case 'get_timeline': {
      const yearOf = (s) => { const m = String(s || '').match(/(19|20)\d{2}/g);
        return m ? Math.max(...m.map(Number)) : 0; };
      const edu = arr(c.education).map((e) => ({ kind: 'education',
        title: (e && (e.title || e.degree || e.name)) || null,
        organisation: (e && (e.school || e.institution || e.organisation || e.organization)) || null,
        period: (e && (e.period || e.years || e.date || e.year)) || null,
        detail: (e && (e.detail || e.description || e.note)) || null }));
      const exp = arr(c.resume && c.resume.experience).map((e) => {
        if (typeof e === 'string') return { kind: 'experience', title: e,
          organisation: null, period: null, detail: null };
        return { kind: 'experience',
          title: (e && (e.title || e.role || e.name)) || null,
          organisation: (e && (e.company || e.organisation || e.organization || e.school)) || null,
          period: (e && (e.period || e.years || e.date || e.year)) || null,
          detail: (e && (e.detail || e.description || e.note)) || null };
      });
      const timeline = [...edu, ...exp]
        .sort((a, b) => yearOf(b.period || b.title) - yearOf(a.period || a.title));
      return { count: timeline.length, timeline };
    }
    case 'get_resume_text': {
      const r = c.resume || {};
      const lines = [];
      lines.push('Linn Htet Aung' + (r.role ? ' — ' + r.role : ''));
      const contact = [c.email, c.phone].filter(Boolean).join(' · ');
      if (contact) lines.push(contact);
      if (c.site && c.site.availability) lines.push(c.site.availability);
      if (r.profile) lines.push('', 'PROFILE', String(r.profile));
      const exp = arr(r.experience);
      if (exp.length) { lines.push('', 'EXPERIENCE');
        exp.forEach((e) => lines.push('- ' + (typeof e === 'string' ? e :
          [e.title || e.role, e.company || e.organisation, e.period]
            .filter(Boolean).join(' · ')))); }
      const edu = arr(c.education);
      if (edu.length) { lines.push('', 'EDUCATION');
        edu.forEach((e) => lines.push('- ' + (typeof e === 'string' ? e :
          [e.title || e.degree, e.school || e.institution, e.period]
            .filter(Boolean).join(' · ')))); }
      const skills = c.skills && typeof c.skills === 'object' ? c.skills : {};
      const skillLines = Object.entries(skills)
        .filter(([, v]) => Array.isArray(v) && v.length)
        .map(([k, v]) => k + ': ' + v.join(', '));
      if (skillLines.length) lines.push('', 'SKILLS', ...skillLines);
      const featured = arr(c.projects).filter((x) => x && x.featured === true);
      const shown = (featured.length ? featured : arr(c.projects)).slice(0, 8);
      if (shown.length) { lines.push('', featured.length ? 'FEATURED PROJECTS' : 'PROJECTS');
        shown.forEach((x) => lines.push('- ' + x.title +
          (x.link ? ' — ' + x.link : '') +
          (x.description ? ': ' + x.description : ''))); }
      const text = lines.join('\n');
      return { text, chars: text.length, lines: lines.length };
    }
    case 'get_content_health': {
      const projects = arr(c.projects);
      const issues = [];
      const seen = new Set(); const dupes = [];
      const byCategory = {};
      projects.forEach((proj) => {
        const title = (proj && proj.title) || '(untitled)';
        const key = String(title).trim().toLowerCase();
        if (seen.has(key)) dupes.push(title); seen.add(key);
        if (!proj || !proj.link) issues.push(title + ': missing link');
        if (!proj || !proj.image) issues.push(title + ': no image');
        if (!proj || !proj.description || String(proj.description).length < 40) {
          issues.push(title + ': description under 40 chars');
        }
        if (!proj || !Array.isArray(proj.tags) || !proj.tags.length) {
          issues.push(title + ': no tags');
        }
        String((proj && proj.category) || '').split(/\s+/).filter(Boolean)
          .forEach((cat) => { byCategory[cat] = (byCategory[cat] || 0) + 1; });
        if (!proj || !proj.category) issues.push(title + ': no category');
      });
      if (!c.phone) issues.push('missing phone');
      if (!c.email) issues.push('missing email');
      if (!c.about) issues.push('missing about');
      if (!arr(c.education).length) issues.push('no education entries');
      const skills = c.skills && typeof c.skills === 'object' ? c.skills : {};
      if (!Object.values(skills).some((v) => Array.isArray(v) && v.length)) {
        issues.push('no skills listed');
      }
      const checks = projects.length * 5 + 5;
      return { projects: projects.length, byCategory, duplicateTitles: dupes,
        issues, issueCount: issues.length,
        healthScore: checks ? Math.max(0, Math.round((1 - issues.length / checks) * 100)) : 0 };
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
  if (name === 'update_typed_phrases') {
    let phrases;
    if (Array.isArray(a.phrases)) phrases = a.phrases;
    else if (typeof a.phrases === 'string') phrases = a.phrases.split(/[,\n]/);
    else bad('phrases must be array or comma/newline string');
    phrases = phrases.map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter(Boolean).slice(0, 10);
    if (!phrases.length) bad('supply at least one phrase');
    if (phrases.some((x) => x.length > 80)) bad('each phrase max 80 chars');
    c.typedPhrases = phrases;
    return { ok: true, typedPhrases: phrases };
  }
  if (!Array.isArray(c.projects) || !c.projects.length) bad('no saved projects; save via /admin.html first');
  if (name === 'set_featured_project') {
    const title = clean(a.title, 200, 'title');
    if (typeof a.featured !== 'boolean') bad('featured must be true or false');
    const idx = c.projects.findIndex((x) => sameTitle(x, title));
    if (idx < 0) bad('project not found: ' + title);
    c.projects[idx] = Object.assign({}, c.projects[idx], { featured: a.featured });
    return { ok: true, title: c.projects[idx].title, featured: a.featured,
      featuredCount: c.projects.filter((x) => x && x.featured === true).length };
  }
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
  if (name === 'update_project' || name === 'reorder_project') {
    const title = clean(a.title, 200, 'title');
    const idx = c.projects.findIndex((x) => sameTitle(x, title));
    if (idx < 0) bad('project not found: ' + title);
    if (name === 'reorder_project') {
      let target;
      if (a.position !== undefined) {
        if (!Number.isInteger(a.position) || a.position < 1 ||
            a.position > c.projects.length) {
          bad('position must be 1-' + c.projects.length);
        }
        target = a.position - 1;
      } else if (a.direction === 'up' || a.direction === 'down') {
        target = idx + (a.direction === 'up' ? -1 : 1);
        if (target < 0 || target >= c.projects.length) {
          return { ok: true, moved: false, title, position: idx + 1,
            projects: c.projects.length };
        }
      } else bad('supply position or direction');
      const [moved] = c.projects.splice(idx, 1);
      c.projects.splice(target, 0, moved);
      return { ok: true, moved: true, title: moved.title,
        from: idx + 1, position: target + 1, projects: c.projects.length,
        order: c.projects.map((x) => x.title) };
    }
    const fields = ['newTitle', 'description', 'link', 'tags', 'category']
      .filter((k) => a[k] !== undefined);
    if (!fields.length) bad('supply at least one field to update');
    const next = Object.assign({}, c.projects[idx]);
    if (a.newTitle !== undefined) {
      next.title = clean(a.newTitle, 200, 'newTitle');
      if (c.projects.some((x, i) => i !== idx && sameTitle(x, next.title))) {
        bad('title exists: ' + next.title);
      }
    }
    if (a.description !== undefined) next.description = clean(a.description, 2000, 'description');
    if (a.link !== undefined) {
      next.link = clean(a.link, 2000, 'link');
      let url; try { url = new URL(next.link); } catch (_) { bad('link must be http(s) URL'); }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') bad('link must be http(s) URL');
    }
    if (a.category !== undefined) next.category = clean(a.category, 100, 'category');
    if (a.tags !== undefined) {
      let tags;
      if (Array.isArray(a.tags)) tags = a.tags;
      else if (typeof a.tags === 'string') tags = a.tags.split(',');
      else bad('tags must be array or comma-string');
      next.tags = tags.map((t) => (typeof t === 'string' ? t.trim() : ''))
        .filter(Boolean).slice(0, 20);
      if (next.tags.some((t) => t.length > 50)) bad('each tag max 50 chars');
    }
    c.projects[idx] = next;
    return { ok: true, project: { title: next.title, description: next.description,
      link: next.link, tags: next.tags, category: next.category,
      hasImage: !!next.image }, projects: c.projects.length };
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
    if (GATED.has(name)) {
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
module.exports.TOOLS = TOOLS;
module.exports.callTool = callTool;
module.exports.writeTool = writeTool;
