// "Learn more" lookups through SerpApi's Google News engine. Free plan: 250 searches a month, so results are cached for an hour.
import { send, getQuery, fetchWithTimeout, clip } from '../lib/http.js';

export async function serpNews(q) {
  const key = process.env.SERPAPI_API_KEY;
  if (!key) return { ok: false, reason: 'SERPAPI_API_KEY not set', items: [] };
  const r = await fetchWithTimeout(`https://serpapi.com/search.json?engine=google_news&q=${encodeURIComponent(q)}&hl=en&gl=us&api_key=${encodeURIComponent(key)}`, {}, 8000);
  const d = await r.json();
  if (!r.ok || d.error) return { ok: false, reason: d.error || `status ${r.status}`, items: [] };
  const items = (d.news_results || []).slice(0, 8).map(n => ({ title: n.title || n.highlight?.title, url: n.link || n.highlight?.link, source: n.source?.name || n.highlight?.source?.name, date: n.date || n.iso_date }));
  return { ok: true, items: items.filter(i => i.title && i.url) };
}

export default async function handler(req, res) {
  const q = clip(getQuery(req).q, 120).trim();
  if (!q) return send(res, 400, { error: 'Add ?q=' });
  try {
    const out = await serpNews(q);
    if (!out.ok) return send(res, 200, { fallback: true, reason: out.reason, url: `https://news.google.com/search?q=${encodeURIComponent(q)}` });
    send(res, 200, { query: q, items: out.items }, 3600);
  } catch (e) {
    send(res, 200, { fallback: true, reason: e.message, url: `https://news.google.com/search?q=${encodeURIComponent(q)}` });
  }
}
