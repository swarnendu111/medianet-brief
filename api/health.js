import { send, getQuery, rateLimited } from '../lib/http.js';
import { aiStatus, generate } from '../lib/ai.js';
import { FEEDS, WATCHLIST } from '../lib/config.js';

export default async function handler(req, res) {
  const ai = aiStatus();
  let probe;
  if (getQuery(req).probe === '1' && ai.ready && !rateLimited(req, 'probe', 5)) {
    const t0 = Date.now();
    try { const mo = getQuery(req).model; const out = await generate({ system: 'Reply with one word.', prompt: 'Say ready.', maxTokens: 20, modelOverride: /^gemini-[a-z0-9.-]{3,40}$/.test(mo || '') ? mo : undefined }); probe = { ok: true, model: out.model, ms: Date.now() - t0, reply: out.text.slice(0, 40), fellBackFrom: out.tried }; }
    catch (e) { probe = { ok: false, ms: Date.now() - t0, error: String(e.message).slice(0, 300) }; }
  }
  send(res, 200, {
    ok: true,
    time: new Date().toISOString(),
    ai,
    keys: {
      GEMINI_API_KEY: !!process.env.GEMINI_API_KEY,
      NEWSDATA_API_KEY: !!process.env.NEWSDATA_API_KEY,
      GNEWS_API_KEY: !!process.env.GNEWS_API_KEY,
      SERPAPI_API_KEY: !!process.env.SERPAPI_API_KEY,
      ANTHROPIC_API_KEY: !!process.env.ANTHROPIC_API_KEY,
      OPENAI_API_KEY: !!process.env.OPENAI_API_KEY,
    },
    probe,
    feeds: FEEDS.length,
    watchlist: WATCHLIST.length,
    note: 'Keys are only reported as present or missing. Values never leave the server.',
  });
}
