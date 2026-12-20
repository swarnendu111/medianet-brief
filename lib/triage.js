// AI triage for the live lane. Tested before it was switched on: on 297 hand-labelled items
// (20 relevant), watchlist rules found 4 of 20 (20% recall); this judge's "must see" found 14 of 20
// with 1 false alarm, and "must see or context" found all 20. See eval/ and the case document.
import { generate, parseJson } from './ai.js';

export const TRIAGE_SYSTEM = `You screen news for Media.net's leadership brief. Media.net is an independent sell-side ad tech company (contextual ads, header bidding, an ad exchange), #2 in contextual advertising, with Microsoft Bing and Yahoo as search partners and DSPs such as Criteo, The Trade Desk and Google DV360 as demand.
A leader should see an item if it is about: Media.net itself; a revenue-critical partner (Microsoft Advertising, Yahoo, Google ad products and policy, top DSPs); a competitor's strategic move (deals, launches, results of ad tech or ad platform firms such as Amazon Ads); binding regulation or court rulings affecting ad tech, privacy, advertising or publishers; or a market shift for publishers and programmatic advertising (AI search traffic, CTV, curation, MFA).
Score each item 2 = must see, 1 = useful context, 0 = not relevant. Generic how-to articles, opinion pieces without news, agency account moves, consumer tech and unrelated business news are 0.
Return JSON only: {"r": [[id, score], ...]} covering every id.`;

export const line = i => `${i.id} | ${i.source} | ${i.title} | ${(i.summary || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 220)}`;

// items need { id, source, title, summary }. Returns { scores: {id: 0|1|2}, model, failed, batches }.
export async function triage(items, size = 30) {
  const batches = [];
  for (let k = 0; k < items.length; k += size) batches.push(items.slice(k, k + size));
  let model = null, failed = 0;
  const outs = await Promise.all(batches.map(b => generate({ system: TRIAGE_SYSTEM, json: true, maxTokens: 900, prompt: b.map(line).join('\n') })
    .then(o => { model = o.model; return parseJson(o.text)?.r || []; })
    .catch(() => { failed++; return []; })));
  const scores = {};
  outs.flat().forEach(x => { if (Array.isArray(x)) scores[String(x[0])] = Number(x[1]) || 0; });
  return { scores, model, failed, batches: batches.length };
}
