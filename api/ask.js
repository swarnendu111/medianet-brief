// "Story so far" ask box. Answers only from the story's sources (plus optional SerpApi results), with numbered citations.
import { send, readBody, rateLimited, clip } from '../lib/http.js';
import { generate } from '../lib/ai.js';
import { serpNews } from './search.js';

const SYSTEM = `You answer questions from senior executives at Media.net, an independent sell-side ad tech platform and the #2 contextual advertising business.
Rules:
- Use only the numbered sources provided. Cite each claim with [n].
- If the sources do not answer the question, say "The sources here do not cover that." and suggest what to check.
- Keep it under 90 words, plain English, no hype.
- If you add interpretation for Media.net, mark it with "Analysis:" at the start of that sentence.`;

export default async function handler(req, res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
  if (rateLimited(req, 'ask', 15)) return send(res, 429, { fallback: true, reason: 'Question limit reached for now. Suggested questions still work.' });
  let body;
  try { body = await readBody(req); } catch { return send(res, 413, { error: 'Too large' }); }
  const question = clip(body.question, 300).trim();
  const thread = body.thread || {};
  if (!question) return send(res, 400, { error: 'Missing question' });

  const refs = [];
  (thread.timeline || []).slice(0, 12).forEach(t => refs.push({ text: `${t.date}: ${clip(t.text, 300)}`, name: t.source, url: t.url }));
  (thread.facts || []).slice(0, 8).forEach(f => refs.push({ text: clip(f, 300), name: thread.cardSource || 'Card', url: thread.cardUrl || '' }));

  let web = false;
  if (body.useWeb) {
    try {
      const s = await serpNews(clip(thread.title || question, 100));
      if (s.ok) { web = true; s.items.slice(0, 5).forEach(i => refs.push({ text: `${i.date || ''} ${i.title}`, name: i.source, url: i.url })); }
    } catch {}
  }

  const context = refs.map((r, i) => `[${i + 1}] ${r.text} (source: ${r.name || 'unknown'})`).join('\n');
  const prompt = `Story: ${clip(thread.title, 200)}\nBackground: ${clip(thread.background, 600)}\n\nSources:\n${context}\n\nQuestion: ${question}`;
  try {
    const out = await generate({ system: SYSTEM, prompt, maxTokens: 400 });
    const answer = out.text.trim();
    const cited = new Set([...answer.matchAll(/\[(\d+)\]/g)].map(m => Number(m[1])));
    send(res, 200, { answer, refs: refs.map((r, i) => ({ n: i + 1, name: r.name, url: r.url })).filter(r => cited.has(r.n)), provider: out.provider, model: out.model, web });
  } catch (e) {
    send(res, 200, { fallback: true, reason: e.message });
  }
}
