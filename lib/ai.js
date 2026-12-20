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
      : (process.env.GEMINI_MODEL || 'gemini-flash-latest');
  return { provider, model, ready: !!keys[provider] };
}

// Returns { text, provider, model } or throws.
export async function generate({ system, prompt, json = false, maxTokens = 700 }) {
  const { provider, model, ready } = aiStatus();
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
  // unavailable or out of quota for this key. Extra output room covers thinking tokens.
  const chain = [...new Set([model, 'gemini-flash-latest', 'gemini-flash-lite-latest'])];
  let lastErr;
  for (const m of chain) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`;
    const r = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens + 3000, ...(json ? { responseMimeType: 'application/json' } : {}) },
      }),
    }, 20000);
    let d = {}; try { d = await r.json(); } catch {}
    if (!r.ok) {
      lastErr = new Error(d?.error?.message || `Gemini error ${r.status}`);
      if ([404, 429, 403, 400].includes(r.status)) continue;
      throw lastErr;
    }
    const text = (d.candidates?.[0]?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
    if (!text) { lastErr = new Error('Empty response from Gemini'); continue; }
    return { text, provider, model: m };
  }
  throw lastErr || new Error('Gemini unavailable');
}

export function parseJson(text) {
  try { return JSON.parse(text); } catch {}
  const m = text.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return null;
}
