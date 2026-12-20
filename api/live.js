// Live lane: RSS feeds plus GDELT, filtered to the watchlist, grouped into stories and scored.
// Cached at the edge for 15 minutes so visitors never hammer the sources.
import { send, fetchWithTimeout, getQuery } from '../lib/http.js';
import { fetchFeed } from '../lib/rss.js';
import { FEEDS, WATCHLIST } from '../lib/config.js';
import { cluster, scoreItem, matchEntities } from '../lib/match.js';

const HOURS = 48;
const hash = s => { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };

function gdeltDate(s) {
  // 20261218T093000Z -> ISO
  const m = (s || '').match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

async function fetchGdelt() {
  const started = Date.now();
  const terms = ['"media.net"', 'criteo', 'pubmatic', 'magnite', '"trade desk"', '"ad tech"', 'adtech', 'programmatic', '"header bidding"', 'dpdp', '"ai overviews"'];
  const q = `(${terms.join(' OR ')})`;
  const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(q)}&mode=artlist&maxrecords=75&timespan=24h&format=json&sort=datedesc`;
  try {
    const r = await fetchWithTimeout(url, {}, 12000);
    if (!r.ok) return { name: 'GDELT', ok: false, status: r.status, items: [], ms: Date.now() - started };
    const d = await r.json().catch(() => ({}));
    const items = (d.articles || []).map(a => ({
      title: a.title, url: a.url, date: gdeltDate(a.seendate), summary: '', source: a.domain,
      tier: 3, group: 'GDELT discovery', language: a.language, translated: a.language && a.language !== 'English',
    }));
    return { name: 'GDELT', ok: true, status: r.status, items, ms: Date.now() - started };
  } catch (e) {
    return { name: 'GDELT', ok: false, status: 0, error: e.message, items: [], ms: Date.now() - started };
  }
}

export default async function handler(req, res) {
  const q = getQuery(req);
  const limit = Math.min(Number(q.limit) || 12, 30);
  const results = await Promise.all([...FEEDS.map(f => fetchFeed(f)), fetchGdelt()]);
  const all = results.flatMap(r => r.items);
  const cutoff = Date.now() - HOURS * 3600 * 1000;
  const recent = all.filter(i => !i.date || new Date(i.date).getTime() >= cutoff);
  const matched = recent.filter(i => matchEntities(`${i.title} ${i.summary || ''}`).length > 0);
  const stories = cluster(matched).map(g => {
    const s = scoreItem(g.anchor, g.sourceCount);
    return {
      id: 'live-' + hash(g.anchor.url || g.anchor.title),
      headline: g.anchor.title,
      summary: g.anchor.summary,
      url: g.anchor.url,
      source: g.anchor.source,
      tier: g.anchor.tier,
      date: g.anchor.date,
      translated: !!g.anchor.translated,
      language: g.anchor.language || 'English',
      sourceCount: g.sourceCount,
      singleSource: g.sourceCount === 1,
      others: g.items.slice(1, 5).map(i => ({ source: i.source, url: i.url, title: i.title })),
      ...s,
    };
  }).sort((a, b) => b.score - a.score);

  send(res, 200, {
    generatedAt: new Date().toISOString(),
    counts: { feedsTried: results.length, feedsOk: results.filter(r => r.ok).length, articles: all.length, recent: recent.length, matched: matched.length, stories: stories.length },
    feeds: results.map(r => ({ name: r.name, ok: r.ok, status: r.status, items: r.items.length, ms: r.ms, error: r.error })),
    stories: stories.slice(0, limit),
    watchlistSize: WATCHLIST.length,
  }, 900);
}
