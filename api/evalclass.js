// Evaluation tool, not used by the app: asks the model to judge relevance for a batch of
// items passed in the query string, so rule-based scoring can be compared with an LLM judge.
import { send, getQuery, rateLimited } from '../lib/http.js';
import { generate, parseJson } from '../lib/ai.js';

const SYSTEM = `You screen news for Media.net's leadership brief. Media.net is an independent sell-side ad tech company (contextual ads, header bidding, an ad exchange), #2 in contextual advertising, with Microsoft Bing and Yahoo as search partners and DSPs such as Criteo, The Trade Desk and Google DV360 as demand.
A leader should see an item if it is about: Media.net itself; a revenue-critical partner (Microsoft Advertising, Yahoo, Google ad products and policy, top DSPs); a competitor's strategic move (deals, launches, results of ad tech firms); binding regulation or court rulings affecting ad tech, privacy or publishers; or a market shift for publishers and programmatic advertising (AI search traffic, CTV, curation, MFA).
Score each item 2 = must see, 1 = useful context, 0 = not relevant. Generic how-to articles, opinion pieces without news, consumer tech and unrelated business news are 0.
Return JSON only: {"r": [[id, score], ...]} in the same order.`;

export default async function handler(req, res) {
  const q = getQuery(req);
  if (rateLimited(req, 'evalclass', 40)) return send(res, 429, { error: 'Rate limit' });
  let items;
  try { items = JSON.parse(Buffer.from(String(q.b || ''), 'base64url').toString('utf8')); } catch { return send(res, 400, { error: 'Bad batch' }); }
  if (!Array.isArray(items) || !items.length || items.length > 40) return send(res, 400, { error: 'Send 1 to 40 items' });
  const prompt = items.map(([id, h, x]) => `${id} | ${h} | ${x || ''}`).join('\n');
  try {
    const out = await generate({ system: SYSTEM, prompt, json: true, maxTokens: 900 });
    const d = parseJson(out.text);
    send(res, 200, { model: out.model, r: d?.r || [], tried: out.tried });
  } catch (e) { send(res, 200, { error: e.message }); }
}
