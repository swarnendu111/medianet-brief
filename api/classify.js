// Decides whether a new article adds facts to a known story thread: new, update, repeat or pattern.
import { send, readBody, rateLimited, clip } from '../lib/http.js';
import { generate, parseJson } from '../lib/ai.js';
import { THREADS } from '../lib/config.js';
import { similar } from '../lib/match.js';

const SYSTEM = `You compare a new article with what is already known about a story thread.
Return JSON only: {"state": "new" | "update" | "repeat" | "pattern", "newFacts": [strings, facts in the article not already known], "reason": string (one sentence)}
- repeat: same event, nothing new
- update: same story, at least one new fact (number, date, actor, decision)
- pattern: a separate event of the same type for the same company or theme
- new: unrelated to the thread`;

function heuristic(item, threadId) {
  let best = { id: null, sim: 0 };
  for (const [id, t] of Object.entries(THREADS)) {
    const sim = Math.max(similar(item.title, t.title), ...t.timeline.map(x => similar(item.title, x)));
    if (sim > best.sim) best = { id, sim };
  }
  const id = threadId || best.id;
  const sim = threadId ? Math.max(...(THREADS[threadId]?.timeline || ['']).map(x => similar(item.title, x))) : best.sim;
  const state = sim >= 0.5 ? 'repeat' : sim >= 0.18 ? 'update' : 'new';
  return { state, threadId: state === 'new' ? null : id, newFacts: [], reason: `Heuristic: word overlap ${Math.round(sim * 100)}% with the closest known event.`, ai: false };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  let body;
  try { body = await readBody(req); } catch { return send(res, 413, { error: 'Too large' }); }
  const item = { title: clip(body.item?.title, 300), summary: clip(body.item?.summary, 1000) };
  if (!item.title) return send(res, 400, { error: 'Missing item.title' });
  const h = heuristic(item, body.threadId);
  if (!h.threadId || rateLimited(req, 'classify', 30)) return send(res, 200, h);
  const t = THREADS[h.threadId];
  try {
    const out = await generate({ system: SYSTEM, json: true, maxTokens: 300, prompt: `Thread: ${t.title}\nKnown events:\n- ${t.timeline.join('\n- ')}\n\nNew article:\n${item.title}\n${item.summary}` });
    const d = parseJson(out.text);
    if (!d || !d.state) throw new Error('Could not parse');
    send(res, 200, { ...d, threadId: h.threadId, ai: true, provider: out.provider, model: out.model });
  } catch (e) {
    send(res, 200, { ...h, aiError: e.message });
  }
}
