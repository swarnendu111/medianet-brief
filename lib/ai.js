// One place for every AI call. Switch providers with the AI_PROVIDER environment variable.
// gemini (default, free tier key from Google AI Studio), anthropic, or openai.
import { fetchWithTimeout } from './http.js';

export function aiStatus() {
  const provider = (process.env.AI_PROVIDER || 'gemini').toLowerCase();
  const keys = {
    gemini: !!process.env.GEMINI_API_KEY,
    anthropic: !!process.env.ANTHROPIC_API_KEY,
    openai: !!process.env.OPENAI_API_KEY,
  };
  const model = provider === 'anthropic'
    ? (process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5')
    : provider === 'openai'
      ? (process.env.OPENAI_MODEL || 'gpt-5-mini')
      : (process.env.GEMINI_MODEL || 'gemini-flash-lite-latest');
  return { provider, model, ready: !!keys[provider] };
}

// Returns { text, provider, model } or throws.
export async function generate({ system, prompt, json = false, maxTokens = 700, modelOverride }) {
  const st = aiStatus(); const { provider, ready } = st; const model = modelOverride || st.model;
  if (!ready) throw new Error(`No API key for ${provider}`);

  if (provider === 'anthropic') {
    const r = await fetchWithTimeout('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }] }),
    }, 20000);
    const d = await r.json();
    if (!r.ok) throw new Error(d?.error?.message || `Anthropic error ${r.status}`);
    return { text: (d.content || []).map(c => c.text || '').join(''), provider, model };
  }

  if (provider === 'openai') {
    const r = await fetchWithTimeout('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], ...(json ? { response_format: { type: 'json_object' } } : {}) }),
    }, 20000);
    const d = await r.json();
    if (!r.ok) throw new Error(d?.error?.message || `OpenAI error ${r.status}`);
    return { text: d.choices?.[0]?.message?.content || '', provider, model };
  }

  // Gemini (default). Tries the chosen model first, then free-tier aliases if it is
  // unavailable, slow or out of quota. Asks for low thinking so answers come back fast;
  // if a model rejects that setting, the same model is retried without it.
  // Lite answers in a few seconds on the free tier; the full Flash alias can take over 12s when busy.
  const chain = [...new Set([...(process.env.GEMINI_MODEL || modelOverride ? [model] : []), 'gemini-flash-lite-latest', 'gemini-flash-latest'])];
  const deadline = Date.now() + 21000;
  let lastErr; const tried = [];
  for (const m of chain) {
    for (const thinking of [true, false]) {
      const left = deadline - Date.now();
      if (left < 2500) break;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`;
      const generationConfig = { temperature: 0.2, maxOutputTokens: maxTokens + 1500, ...(json ? { responseMimeType: 'application/json' } : {}), ...(thinking ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) };
      let r, d = {};
      try {
        r = await fetchWithTimeout(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
          body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig }),
        }, Math.min(left, m === model ? 12000 : 8000));
        try { d = await r.json(); } catch {}
      } catch (e) { lastErr = new Error(`${m}: ${e.name === 'AbortError' ? 'timed out' : e.message}`); tried.push(lastErr.message); break; }
      if (!r.ok) {
        lastErr = new Error(`${m}: ${d?.error?.message || 'HTTP ' + r.status}`); tried.push(`${r.status} ${lastErr.message.slice(0, 160)}`);
        if (r.status === 400 && thinking) continue; // retry without the thinking setting
        break; // next model
      }
      const text = (d.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
      if (!text) { lastErr = new Error(`${m}: empty response`); break; }
      return { text, provider, model: m, tried };
    }
  }
  throw lastErr || new Error('Gemini unavailable');
}

export function parseJson(text) {
  try { return JSON.parse(text); } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}
