// Watchlist matching, story grouping and scoring for live items.
// The same logic is mirrored in assets/app.js so the Developer view can show each score's parts.
import { WATCHLIST } from './config.js';

const STOP = new Set('about after again against also among another because been before being between both could does doing during each from further have having here into itself just more most other over same should since some such than that their them then there these they this those through under until very what when where which while will with would your says said year week today news report reports new the and for are but not you all can her was one our out has his how its may now get set off'.split(' '));

export function tokens(s) {
  return (s || '').toLowerCase().replace(/[^a-z0-9\u0900-\u097f$ ]+/g, ' ').split(/\s+/).filter(w => w.length > 3 && !STOP.has(w));
}

// Broad entities (themes, Google, regulators with generic names) only count when the
// text is also about advertising or media. Stops "acquisition" or "Gemini" news that has
// nothing to do with ad tech from entering the brief.
const INDUSTRY = /\b(ad|ads|advert\w*|adtech|ad tech|programmatic|publisher\w*|ssp|dsp|marketer\w*|marketing|media buy\w*|cpm|header bidding|brand safety|ad network|ad server|monetiz\w*|monetis\w*|search traffic|seo|newsroom\w*)\b/i;

export function matchEntities(text, opts = {}) {
  const t = ` ${(text || '').toLowerCase()} `;
  const industry = INDUSTRY.test(t);
  const hits = [];
  for (const e of WATCHLIST) {
    if (e.context === 'industry' && !industry && !opts.ignoreContext) continue;
    const names = [e.name.toLowerCase(), ...(e.aliases || [])];
    if (names.some(a => a && (a.length <= 4 ? new RegExp(`[^a-z]${a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^a-z]`).test(t) : t.includes(a)))) hits.push(e);
  }
  return hits;
}

const EVENTS = [
  { type: 'Deal', w: 1.0, re: /\b(acquir|acquisition|buys|merger|takeover|offer for|bid for|to buy)\w*/i },
  { type: 'Regulation or ruling', w: 0.95, re: /\b(court|ruling|judge|fine[sd]?|antitrust|regulator|ftc|doj|cci|lawsuit|sues|rules|compliance|consent manager|probe)\b/i },
  { type: 'Earnings', w: 0.85, re: /\b(revenue|earnings|quarter|q[1-4]|guidance)\b/i },
  { type: 'Leadership', w: 0.8, re: /\b(ceo|appoints|names .* as|steps down|hires|chief)\b/i },
  { type: 'Launch or partnership', w: 0.75, re: /\b(launch|unveil|introduc|partner|integrat|rolls out|adds)\w*/i },
];

export function eventOf(text) {
  for (const e of EVENTS) if (e.re.test(text)) return e;
  return { type: 'Other', w: 0.6 };
}

const LEVEL_BY_TYPE = { 'Own company': 1, 'Search and demand partner': 2, 'Demand partner': 2, 'Data partner': 2, 'Competitor and partner': 2, 'Competitor and demand partner': 2, 'Competitor': 3, 'Verification': 3, 'Regulation': 4, 'Theme': 5 };

export function scoreItem(item, clusterSize = 1) {
  const text = `${item.title} ${item.summary || ''}`;
  const ents = matchEntities(text);
  const entityRaw = ents.reduce((s, e) => s + (e.weight || 1), 0);
  const entity = Math.min(1, entityRaw / 4);
  const ev = eventOf(text);
  const source = item.tier === 1 ? 1 : item.tier === 2 ? 0.9 : 0.75;
  const exclusivity = clusterSize <= 2 && (item.tier || 3) <= 2 && ev.type !== 'Other' ? 0.1 : 0;
  const level = ents.length ? Math.min(...ents.map(e => LEVEL_BY_TYPE[e.type] || 5)) : 5;
  const score = Math.min(1, entity * ev.w * source + exclusivity);
  return { score: Math.round(score * 100) / 100, parts: { entity: Math.round(entity * 100) / 100, event: ev.w, source, exclusivity }, eventType: ev.type, entities: ents.map(e => e.name), level };
}

export function cluster(items) {
  const groups = [];
  for (const it of items) {
    const tk = new Set(tokens(it.title));
    let best = null, bestSim = 0;
    for (const g of groups) {
      const inter = [...tk].filter(x => g.tokens.has(x)).length;
      const sim = inter / Math.max(1, new Set([...tk, ...g.tokens]).size);
      if ((sim > bestSim && sim >= 0.34) || inter >= 4) { best = g; bestSim = sim; }
    }
    if (best) { best.items.push(it); tk.forEach(x => best.tokens.add(x)); }
    else groups.push({ tokens: tk, items: [it] });
  }
  return groups.map(g => {
    const sorted = g.items.sort((a, b) => (a.tier || 3) - (b.tier || 3));
    return { anchor: sorted[0], items: sorted, sourceCount: new Set(sorted.map(i => i.source)).size };
  });
}

export function similar(a, b) {
  const A = new Set(tokens(a)), B = new Set(tokens(b));
  const inter = [...A].filter(x => B.has(x)).length;
  return inter / Math.max(1, new Set([...A, ...B]).size);
}
