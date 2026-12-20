import { send } from '../lib/http.js';
import { aiStatus } from '../lib/ai.js';
import { FEEDS, WATCHLIST } from '../lib/config.js';

export default function handler(req, res) {
  const ai = aiStatus();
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
    feeds: FEEDS.length,
    watchlist: WATCHLIST.length,
    note: 'Keys are only reported as present or missing. Values never leave the server.',
  });
}
