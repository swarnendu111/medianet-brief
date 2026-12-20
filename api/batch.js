// Morning batch: NewsData.io (free tier, about 12 hours delayed) and GNews (cross-checked, lower priority).
// Cached for 2 hours so the free daily credits last: at most ~12 refreshes a day x 3 NewsData queries.
import { send } from '../lib/http.js';
import { fetchWithTimeout } from '../lib/http.js';
import { matchEntities, scoreItem, similar } from '../lib/match.js';
import { SOURCE_TIERS } from '../lib/config.js';

// Free news APIs carry a lot of auto-generated stock-ticker copy. None of it is news a leader needs.
const JUNK_DOMAINS = /(americanbankingnews|defenseworld|thelincolnianonline|dailypolitical|insidertrades|marketbeat|baseballnewssource|themarketsdaily|tickerreport|thecerbatgem|wkrb13|etfdailynews|modernreaders|zolmax|com-unik|thestockobserver|transcriptdaily|financial-market-news|dispatchtribunal|sportsperspectives|theenterpriseleader|tikr|stocktitan)\./i;
const JUNK_TITLE = /\b(NASDAQ|NYSE):|\$[A-Z]{2,5}\b|\bshares? of\b|\bstake in\b|\binsider (selling|buying|sells|buys)\b|\bsells [\d,]+ shares\b|\bprice target\b|\b(upgraded|downgraded|rating)\b|\b52-week\b|\b12-month high\b|time to buy|\bshort interest\b|\bcontrasting\b|\breviewing\b|head to head|\bstock (rating|position)\b/i;
const tierOf = name => SOURCE_TIERS[(name || '').toLowerCase()] || 3;
function clean(items) {
  const seen = new Set();
  return items.filter(i => {
    if (!i.title || JUNK_DOMAINS.test(i.url || '') || JUNK_TITLE.test(i.title)) return false;
    const k = i.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 80);
    if (seen.has(k)) return false; seen.add(k); return true;
  }).map(i => ({ ...i, tier: tierOf(i.source) }));
}

const QUERIES = ['adtech OR "ad tech" OR programmatic', 'Criteo OR PubMatic OR Magnite OR "Trade Desk"', '"Google ad tech" OR DPDP OR "AI Overviews"'];

async function newsdata() {
  const key = process.env.NEWSDATA_API_KEY;
  if (!key) return { ok: false, reason: 'NEWSDATA_API_KEY not set', items: [] };
  const items = [];
  const errors = [];
  for (const q of QUERIES) {
    try {
      const r = await fetchWithTimeout(`https://newsdata.io/api/1/latest?apikey=${encodeURIComponent(key)}&q=${encodeURIComponent(q)}&language=en`, {}, 7000);
      const d = await r.json();
      if (!r.ok || d.status !== 'success') { errors.push(d?.results?.message || `status ${r.status}`); continue; }
      for (const a of d.results || []) items.push({ title: a.title, url: a.link, date: a.pubDate ? new Date(a.pubDate.replace(' ', 'T') + 'Z').toISOString() : null, summary: (a.description || '').slice(0, 300), source: a.source_name || a.source_id, tier: 2, api: 'NewsData' });
    } catch (e) { errors.push(e.message); }
  }
  return { ok: items.length > 0, errors, items, note: 'Free plan: results arrive about 12 hours late' };
}

async function gnews() {
  const key = process.env.GNEWS_API_KEY;
  if (!key) return { ok: false, reason: 'GNEWS_API_KEY not set', items: [] };
  try {
    const q = 'adtech OR programmatic OR Criteo OR PubMatic OR Magnite';
    const r = await fetchWithTimeout(`https://gnews.io/api/v4/search?q=${encodeURIComponent(q)}&lang=en&max=10&apikey=${encodeURIComponent(key)}`, {}, 7000);
    const d = await r.json();
    if (!r.ok) return { ok: false, reason: (d.errors || []).join(', ') || `status ${r.status}`, items: [] };
    return { ok: true, items: (d.articles || []).map(a => ({ title: a.title, url: a.url, date: a.publishedAt, summary: (a.description || '').slice(0, 300), source: a.source?.name, tier: 3, api: 'GNews' })), note: 'Free plan: about 12 hours late; every item needs a second source' };
  } catch (e) { return { ok: false, reason: e.message, items: [] }; }
}

export default async function handler(req, res) {
  const [nd, gn] = await Promise.all([newsdata(), gnews()]);
  const ndRaw = nd.items.length, gnRaw = gn.items.length;
  nd.items = clean(nd.items); gn.items = clean(gn.items);
  const nItems = nd.items.filter(i => matchEntities(`${i.title} ${i.summary}`).length).map(i => ({ ...i, ...scoreItem(i, 1) }));
  // GNews rule: a GNews-only story needs a matching story from another source before it can become a card.
  const gItems = gn.items.filter(i => matchEntities(`${i.title} ${i.summary}`).length).map(i => {
    const ents = new Set(matchEntities(`${i.title} ${i.summary}`).map(e => e.name));
    // Any other outlet counts, whether it came from NewsData or from GNews itself.
    const corroboratedBy = [...nd.items, ...gn.items].find(n => n.source && n.source !== i.source && (similar(n.title, i.title) >= 0.2 || matchEntities(`${n.title} ${n.summary}`).filter(e => ents.has(e.name)).length >= 2));
    return { ...i, ...scoreItem(i, 1), corroborated: !!corroboratedBy, corroboratedBy: corroboratedBy ? corroboratedBy.source : null };
  });
  send(res, 200, {
    generatedAt: new Date().toISOString(),
    newsdata: { ok: nd.ok, raw: ndRaw, junkRemoved: ndRaw - nd.items.length, reason: nd.reason, errors: nd.errors, note: nd.note, count: nItems.length, items: nItems.slice(0, 15) },
    gnews: { ok: gn.ok, raw: gnRaw, reason: gn.reason, note: gn.note, count: gItems.length, items: gItems.slice(0, 10) },
  }, 7200);
}
