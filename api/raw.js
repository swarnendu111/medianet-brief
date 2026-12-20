// Evaluation tool, not used by the app: every recent RSS item in a compact form so a
// labelled test set can be built. ?gn=1 also tests Google News RSS search feeds.
import { send, getQuery, fetchWithTimeout } from '../lib/http.js';
import { fetchFeed, parseFeed } from '../lib/rss.js';
import { FEEDS } from '../lib/config.js';

const hash = s => { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

async function googleNews(q) {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
  const t = Date.now();
  try {
    const r = await fetchWithTimeout(url, {}, 8000);
    const xml = await r.text();
    const items = r.ok ? parseFeed(xml, 'Google News') : [];
    return { q, ok: r.ok, status: r.status, ms: Date.now() - t, count: items.length, sample: items.slice(0, 8).map(i => ({ title: i.title, date: i.date })) };
  } catch (e) { return { q, ok: false, error: e.message, ms: Date.now() - t }; }
}

export default async function handler(req, res) {
  const q = getQuery(req);
  const hours = Math.min(Number(q.hours) || 72, 168);
  const results = await Promise.all(FEEDS.map(f => fetchFeed(f)));
  const cutoff = Date.now() - hours * 3600 * 1000;
  const items = results.flatMap(r => r.items)
    .filter(i => !i.date || new Date(i.date).getTime() >= cutoff)
    .map(i => ({ id: hash(i.url || i.title), s: i.source, t: i.tier, d: (i.date || '').slice(0, 10), h: i.title, x: (i.summary || '').replace(/\s+/g, ' ').slice(0, 160) }))
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .filter(i => !q.after || i.id > q.after)
    .filter(i => q.trade !== '1' || i.t <= 2)
    .map(i => q.short === '1' ? { ...i, x: i.x.slice(0, 90) } : i);
  const out = { generatedAt: new Date().toISOString(), hours, count: items.length, items };
  if (q.gn === '1') out.googleNews = await Promise.all(['criteo OR pubmatic OR magnite OR "trade desk" when:3d', '"ad tech" OR adtech OR programmatic when:3d', '"Media.net" when:7d']).then(x => x);
  send(res, 200, out, 600);
}
