// Brief desk: turn a live item into a draft card for the analyst to approve.
import { send, readBody, rateLimited, clip } from '../lib/http.js';
import { generate, parseJson } from '../lib/ai.js';
import { matchEntities, scoreItem } from '../lib/match.js';

const SYSTEM = `You draft news cards for Media.net's leadership brief. Media.net is an independent sell-side ad tech platform, #2 in contextual advertising, with Microsoft (Bing) and Yahoo as search partners.
Return JSON only: {"headline": string (max 14 words, factual, no hype), "bullets": [2 to 3 strings, each max 22 words, facts only from the input], "connected": string (which watchlist entity or theme this touches), "functions": [from CEO, CFO, CTO, Sales, Partnerships, Strategy, Product, Legal, Finance], "kind": "New" | "Update", "caveat": string or ""}
Never invent numbers or facts not in the input. If the input is thin, say so in caveat. If the input is not in English, translate.`;

function fallbackDraft(item, reason = 'AI unavailable') {
  const s = scoreItem(item, 1);
  const sentences = (item.summary || '').split(/(?<=[.!?])\s+/).filter(x => x.length > 20).slice(0, 2);
  return {
    headline: clip(item.title, 120),
    bullets: sentences.length ? sentences : ['Only the headline is available. Open the source before approving.'],
    connected: s.entities.join(', ') || 'No watchlist match',
    functions: ['CEO'],
    kind: 'New',
    caveat: `Drafted without AI (${String(reason).slice(0, 120)}). Edit before approving.`,
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  let body;
  try { body = await readBody(req); } catch { return send(res, 413, { error: 'Too large' }); }
  const item = { title: clip(body.item?.title, 300), summary: clip(body.item?.summary, 1200), source: clip(body.item?.source, 80), url: clip(body.item?.url, 500), language: clip(body.item?.language, 30) };
  if (!item.title) return send(res, 400, { error: 'Missing item.title' });
  const matched = matchEntities(`${item.title} ${item.summary}`).map(e => e.name);
  if (rateLimited(req, 'draft', 20)) return send(res, 200, { draft: fallbackDraft(item, 'rate limit'), ai: false, reason: 'Rate limit' });
  try {
    const out = await generate({ system: SYSTEM, json: true, maxTokens: 500, prompt: `Watchlist matches: ${matched.join(', ') || 'none'}\nSource: ${item.source} (${item.language || 'English'})\nHeadline: ${item.title}\nSummary: ${item.summary || '(none)'}` });
    const d = parseJson(out.text);
    if (!d || !d.headline) throw new Error('Could not parse draft');
    send(res, 200, { draft: { ...d, bullets: (d.bullets || []).slice(0, 3) }, ai: true, provider: out.provider, model: out.model });
  } catch (e) {
    send(res, 200, { draft: fallbackDraft(item, e.message), ai: false, reason: e.message });
  }
}
