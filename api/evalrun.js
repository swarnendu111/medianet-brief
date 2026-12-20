// Evaluation tool, not used by the app. Takes hand labels (id:0/1/2) for items from /api/raw,
// and returns, per item, what each rule variant and the LLM judge decided, so precision and
// recall can be computed against the labels.
import { send, getQuery, rateLimited } from '../lib/http.js';
import { fetchFeed } from '../lib/rss.js';
import { FEEDS } from '../lib/config.js';
import { matchEntities, scoreItem } from '../lib/match.js';
import { generate, parseJson } from '../lib/ai.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const hash = s => { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); };
const SYSTEM = `You screen news for Media.net's leadership brief. Media.net is an independent sell-side ad tech company (contextual ads, header bidding, an ad exchange), #2 in contextual advertising, with Microsoft Bing and Yahoo as search partners and DSPs such as Criteo, The Trade Desk and Google DV360 as demand.
A leader should see an item if it is about: Media.net itself; a revenue-critical partner (Microsoft Advertising, Yahoo, Google ad products and policy, top DSPs); a competitor's strategic move (deals, launches, results of ad tech or ad platform firms such as Amazon Ads); binding regulation or court rulings affecting ad tech, privacy, advertising or publishers; or a market shift for publishers and programmatic advertising (AI search traffic, CTV, curation, MFA).
Score each item 2 = must see, 1 = useful context, 0 = not relevant. Generic how-to articles, opinion pieces without news, agency account moves, consumer tech and unrelated business news are 0.
Return JSON only: {"r": [[id, score], ...]} covering every id.`;

export default async function handler(req, res) {
  const q = getQuery(req);
  if (rateLimited(req, 'evalrun', 30)) return send(res, 429, { error: 'Rate limit' });
  let labels = Object.fromEntries(String(q.labels || '').split(',').filter(Boolean).map(x => x.split(':')));
  if (!Object.keys(labels).length) labels = JSON.parse(readFileSync(join(process.cwd(), 'eval', 'labels.json'), 'utf8'));
  const part = Number(q.part) || 0, size = Math.min(Number(q.size) || 40, 60);
  const results = await Promise.all(FEEDS.map(f => fetchFeed(f)));
  const seen = new Set();
  const items = results.flatMap(r => r.items).map(i => ({ ...i, id: hash(i.url || i.title) }))
    .filter(i => labels[i.id] !== undefined && !seen.has(i.id) && seen.add(i.id))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const slice = items.slice(part * size, part * size + size);
  const rows = slice.map(i => {
    const text = `${i.title} ${i.summary || ''}`;
    const m = matchEntities(text), mOld = matchEntities(text, { ignoreContext: true }), mTitle = matchEntities(i.title || '');
    const sc = m.length ? scoreItem(i, 1).score : 0;
    return { id: i.id, y: Number(labels[i.id]), r1: m.length > 0 ? 1 : 0, r2: m.length && sc >= 0.45 ? 1 : 0, r3: mOld.length > 0 ? 1 : 0, r4: mTitle.length > 0 ? 1 : 0, sc };
  });
  let llm = {}, model = null, err = null;
  if (q.llm !== '0' && slice.length) {
    const batches = [];
    for (let k = 0; k < slice.length; k += 20) batches.push(slice.slice(k, k + 20));
    const outs = await Promise.all(batches.map(b => generate({ system: SYSTEM, json: true, maxTokens: 700, prompt: b.map(i => `${i.id} | ${i.source} | ${i.title} | ${(i.summary || '').replace(/\s+/g, ' ').slice(0, 220)}`).join('\n') })
      .then(o => { model = o.model; return parseJson(o.text)?.r || []; }).catch(e => { err = e.message; return []; })));
    outs.flat().forEach(([id, s]) => { llm[id] = Number(s); });
  }
  send(res, 200, { total: items.length, part, model, err, rows: rows.map(r => [r.id, r.y, r.r1, r.r2, r.r3, r.r4, llm[r.id] ?? -1]) });
}
