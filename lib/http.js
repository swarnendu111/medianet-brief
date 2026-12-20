// Small helpers so the API files work the same on Vercel and on the local dev server.

export async function readBody(req) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      try { return JSON.parse(req.body); } catch { return {}; }
    }
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error('Body too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

export function send(res, status, data, cacheSeconds = 0) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (cacheSeconds > 0) {
    res.setHeader('Cache-Control', `public, s-maxage=${cacheSeconds}, stale-while-revalidate=${cacheSeconds * 4}`);
  } else {
    res.setHeader('Cache-Control', 'no-store');
  }
  res.end(JSON.stringify(data));
}

export function getQuery(req) {
  const url = new URL(req.url, 'http://localhost');
  return Object.fromEntries(url.searchParams.entries());
}

// Best-effort per-instance rate limit. Protects the free AI quota from casual abuse.
const buckets = new Map();
export function rateLimited(req, key, limit = 20, windowMs = 10 * 60 * 1000) {
  const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'local').toString().split(',')[0].trim();
  const id = `${key}:${ip}`;
  const now = Date.now();
  const b = buckets.get(id) || { count: 0, start: now };
  if (now - b.start > windowMs) { b.count = 0; b.start = now; }
  b.count += 1;
  buckets.set(id, b);
  return b.count > limit;
}

export async function fetchWithTimeout(url, opts = {}, ms = 5000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal, headers: { 'User-Agent': 'Need2KnewsBrief/1.0 (+case study prototype)', ...(opts.headers || {}) } });
  } finally {
    clearTimeout(t);
  }
}

export function clip(s, n) {
  s = (s || '').toString();
  return s.length > n ? s.slice(0, n) : s;
}
