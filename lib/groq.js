// Groq chat completions for clip scoring (and the AI tools), with the free tier's limits built in.
//
// Free tier, per model: 30 requests/min, 1,000 requests/day, 8,000 tokens/min, 200,000 tokens/day
// (https://console.groq.com/docs/rate-limits). The tokens/min check counts the prompt PLUS the
// requested max_completion_tokens, so a request must stay well under 8k in total. We therefore:
//  - size the transcript window from the number of clips asked for,
//  - spread calls over several free models (each has its own limits),
//  - keep a per-instance sliding window of tokens per model and wait/skip instead of getting 429s,
//  - on a real 429 (or an exhausted daily quota) put that model on cooldown (shared via Redis for
//    long ones) and try the next one.
// Everything returns a result object and never throws; callers fall back to Gemini, then heuristics.
import { kvEnabled, kvCommand } from './kv';
import { parseScoreJson } from './scoreparse';
import { buildScorePrompt, normalizeClips, transcriptWindows } from './scoreprompt';

const URL_ = 'https://api.groq.com/openai/v1/chat/completions';
export const GROQ_MODELS = (process.env.GROQ_SCORE_MODELS || 'openai/gpt-oss-120b,qwen/qwen3.8-27b,openai/gpt-oss-20b')
  .split(',').map(x => x.trim()).filter(Boolean);
const TPM_BUDGET = Number(process.env.GROQ_TPM_BUDGET || 7600); // free tier is 8000 per model
const MAX_WAIT_MS = 15000;
const SHARED_COOL_MIN_MS = 60000; // cooldowns this long (daily quota) are shared through Redis

const models = new Map(); // model -> { used: [{ t, tok }], coolUntil, kvCheckedAt }
const st = (m) => { if (!models.has(m)) models.set(m, { used: [], coolUntil: 0, kvCheckedAt: 0 }); return models.get(m); };
export function _resetGroqForTests() { models.clear(); }

// Rough token estimate. English averages ~4 chars/token; timestamps and JSON are heavier, so be conservative.
export const estTokens = (s) => Math.ceil(String(s || '').length / 3);

function windowUsed(m, now) {
  const s = st(m);
  s.used = s.used.filter(u => now - u.t < 60000);
  return s.used.reduce((a, u) => a + u.tok, 0);
}
// ms until `need` tokens fit in this model's minute window (0 = now).
function waitForRoom(m, need, now) {
  const s = st(m);
  let used = windowUsed(m, now);
  if (used + need <= TPM_BUDGET) return 0;
  for (const u of [...s.used].sort((a, b) => a.t - b.t)) {
    used -= u.tok;
    if (used + need <= TPM_BUDGET) return Math.max(0, u.t + 60000 - now);
  }
  return 60000;
}

async function sharedCooling(m) {
  const s = st(m);
  if (!kvEnabled || Date.now() - s.kvCheckedAt < 30000) return;
  s.kvCheckedAt = Date.now();
  try {
    const ttl = Number(await kvCommand(['PTTL', `groq:cool:${m}`]));
    if (ttl > 0) s.coolUntil = Math.max(s.coolUntil, Date.now() + ttl);
  } catch {}
}
function cool(m, ms) {
  const s = st(m);
  s.coolUntil = Math.max(s.coolUntil, Date.now() + ms);
  if (kvEnabled && ms >= SHARED_COOL_MIN_MS) kvCommand(['SET', `groq:cool:${m}`, '1', 'PX', String(Math.round(ms))]).catch(() => {});
}

// "2m59.56s", "7.66s", "120" (seconds) -> ms
export function parseRetryAfter(v) {
  if (v == null) return null;
  const t = String(v).trim();
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * 1000);
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m(?!s))?(?:(\d+(?:\.\d+)?)s)?$/);
  if (!m || !(m[1] || m[2] || m[3])) return null;
  return Math.round(((Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0)) * 1000);
}

const modelParams = (m) => (/gpt-oss/.test(m) ? { reasoning_effort: 'low' } : /qwen/.test(m) ? { reasoning_effort: 'none' } : {});

async function once(model, body, ms, extSignal) {
  const key = process.env.GROQ_API_KEY;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, ms));
  const onExt = () => ctrl.abort();
  extSignal?.addEventListener?.('abort', onExt);
  const t0 = Date.now();
  try {
    const res = await fetch(URL_, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, ...modelParams(model), ...body }),
    });
    const text = await res.text();
    return { status: res.status, ok: res.ok, text, ms: Date.now() - t0, model, retryAfter: parseRetryAfter(res.headers?.get?.('retry-after')) };
  } catch (e) {
    return { status: 0, ok: false, text: '', error: e?.message || String(e), ms: Date.now() - t0, model };
  } finally {
    clearTimeout(timer);
    extSignal?.removeEventListener?.('abort', onExt);
  }
}

// One chat completion. Tries free models in order (skipping any on cooldown or out of minute
// budget). `accept(text)` can reject an unusable answer so the next model gets a go.
// Returns { ok, text, model, ms, usage, status, error }. Never throws.
export async function groqChat({ prompt, maxTokens = 1200, temperature = 0.5, timeoutMs = 40000, perCallMs = 30000, label = 'groq', accept, signal, json = true, modelList = GROQ_MODELS, maxWaitMs = MAX_WAIT_MS } = {}) {
  if (!process.env.GROQ_API_KEY) return { ok: false, status: 0, error: 'no key' };
  const start = Date.now();
  const need = estTokens(prompt) + maxTokens;
  if (need > TPM_BUDGET) return { ok: false, status: 413, error: `request too large for free tier (${need} tokens)` };
  const dead = new Set(); // models that failed this call for a reason other than a rate limit
  let last = { ok: false, status: 0, error: 'no model available' };
  for (let attempt = 0; attempt < modelList.length * 3; attempt++) {
    if (signal?.aborted) break;
    const left = timeoutMs - (Date.now() - start);
    if (left < 2500) { last = { ...last, error: last.error || 'out of time' }; break; }
    await Promise.all(modelList.map(sharedCooling));
    const now = Date.now();
    const alive = modelList.filter(m => !dead.has(m));
    if (!alive.length) break;
    // When every live model is cooling down or out of minute budget, wait for the soonest one
    // (rate-limit windows are short) if that fits in the time left; otherwise give up and fall back.
    const when = (m) => Math.max(st(m).coolUntil - now, waitForRoom(m, need, now), 0);
    let pick = alive.find(m => when(m) === 0);
    if (!pick) {
      const [m, w] = alive.map(m => [m, when(m)]).sort((a, b) => a[1] - b[1])[0];
      if (w > maxWaitMs || w > left - 3000) { last = { ok: false, status: 429, error: `no free-tier capacity for ${Math.round(w / 1000)}s` }; break; }
      await new Promise(r => setTimeout(r, w + 50));
      if (when(m) > 0) continue;
      pick = m;
    }
    const resv = { t: Date.now(), tok: need };
    st(pick).used.push(resv); // reserve before awaiting so parallel calls see it
    const r = await once(pick, {
      messages: [{ role: 'user', content: prompt }],
      temperature, max_completion_tokens: maxTokens, ...(json ? { response_format: { type: 'json_object' } } : {}),
    }, Math.min(left, perCallMs), signal);
    if (r.ok) {
      let data = null;
      try { data = JSON.parse(r.text); } catch {}
      const text = data?.choices?.[0]?.message?.content || '';
      const fin = data?.choices?.[0]?.finish_reason;
      if (text && (!accept || accept(text))) {
        console.log(`${label} ok`, pick, `${r.ms}ms`, JSON.stringify(data?.usage ? { in: data.usage.prompt_tokens, out: data.usage.completion_tokens } : {}));
        return { ok: true, status: 200, text, model: pick, ms: r.ms, usage: data?.usage || null, finishReason: fin };
      }
      console.warn(`${label} unusable answer`, pick, fin, text.slice(0, 120).replace(/\s+/g, ' '));
      last = { ok: false, status: 200, model: pick, ms: r.ms, error: 'unusable answer' };
      dead.add(pick);
      continue;
    }
    st(pick).used = st(pick).used.filter(u => u !== resv); // a refused request used no tokens
    const body = r.text.replace(/\s+/g, ' ').slice(0, 160);
    last = { ok: false, status: r.status, model: pick, ms: r.ms, error: r.error || body };
    if (r.status === 429) {
      const ms = r.retryAfter ?? 20000;
      cool(pick, Math.min(Math.max(ms, 2000), 6 * 3600 * 1000));
      console.warn(`${label} ${pick} rate limited (retry in ${Math.round(ms / 1000)}s)`, body.slice(0, 100));
    } else if (r.status === 401 || r.status === 403) {
      for (const m of modelList) cool(m, 5 * 60 * 1000);
      console.warn(`${label} auth error`, r.status);
      break;
    } else if (r.status === 404 || r.status === 400 || r.status === 413) {
      cool(pick, 10 * 60 * 1000); // model retired / won't take this request: skip for a while
      dead.add(pick);
      console.warn(`${label} ${pick} ${r.status}`, body);
    } else {
      cool(pick, 15000);
      dead.add(pick);
      console.warn(`${label} ${pick} ${r.status || r.error} after ${r.ms}ms`);
    }
  }
  console.warn(`${label} failed`, last.model || '', last.status || '', String(last.error || '').slice(0, 160));
  return last;
}

// ---- Clip scoring --------------------------------------------------------------------------

const MAX_WINDOWS = 3;
const outTokens = (k) => 600 + 200 * k; // measured: ~150 tokens per clip + ~170 reasoning (gpt-oss), with headroom
const TEMPLATE_TOKENS = 700;
const windowChars = (k) => Math.max(4000, (TPM_BUDGET - outTokens(k) - TEMPLATE_TOKENS) * 3);

// Pick the best moments with Groq. Returns { clips } (ranked, non-overlapping) or null.
// Long transcripts are cut into windows that each fit the free tier's per-minute token cap
// (up to MAX_WINDOWS, spread evenly across the video) and scored in parallel; results are merged.
export async function scoreWithGroq(transcript, { videoUrl, format, style, length, count = 1, timeoutMs = 40000, maxWaitMs, signal } = {}) {
  if (!process.env.GROQ_API_KEY) return null;
  const timed = !!transcript?.segments?.length;
  const L = Number(length) || 30;
  let k = count;
  let wins;
  if (timed) {
    wins = transcriptWindows(transcript, windowChars(k));
    if (wins.length > 1) {
      k = Math.min(count, Math.ceil(count / Math.min(wins.length, MAX_WINDOWS)) + 1);
      wins = transcriptWindows(transcript, windowChars(k));
    }
    if (wins.length > MAX_WINDOWS) {
      const keep = new Set(Array.from({ length: MAX_WINDOWS }, (_, i) => Math.round((i * (wins.length - 1)) / (MAX_WINDOWS - 1))));
      wins = wins.filter((_, i) => keep.has(i));
      k = Math.min(count, Math.ceil(count / MAX_WINDOWS) + 1);
    }
  } else {
    const text = String(typeof transcript === 'string' ? transcript : transcript?.text || '').slice(0, windowChars(k));
    wins = text.trim() ? [{ text, lo: 0, hi: Infinity }] : [];
  }
  if (!wins.length) return null;
  const maxTokens = outTokens(k);
  const results = await Promise.all(wins.map(async (w) => {
    const prompt = buildScorePrompt({ transcriptText: w.text, timed, count: k, length: L, videoUrl, format, style });
    let parsed = null;
    const g = await groqChat({
      prompt, maxTokens, temperature: 0.5, timeoutMs, label: 'groq score', signal, ...(maxWaitMs ? { maxWaitMs } : {}),
      accept: (t) => { parsed = parseScoreJson(t); return Array.isArray(parsed?.clips) && parsed.clips.length > 0; },
    });
    if (!g.ok || !parsed) return { ok: false, clips: [] };
    // Keep only clips that start inside this window (the model must not invent times).
    const clips = normalizeClips(parsed.clips).filter(c => !timed || (c.startSec >= w.lo - 5 && c.startSec <= w.hi));
    return { ok: true, clips, model: g.model, usage: g.usage };
  }));
  const all = results.flatMap(r => r.clips).sort((a, b) => b.score - a.score);
  const picked = [];
  for (const c of all) {
    if (picked.length >= count) break;
    if (picked.every(p => Math.abs(p.startSec - c.startSec) >= L)) picked.push(c);
  }
  console.log('groq scores', picked.map(c => [c.startSec, c.score]), { windows: wins.length, models: [...new Set(results.map(r => r.model).filter(Boolean))] });
  return picked.length ? { clips: picked, usage: results.map(r => r.usage).filter(Boolean), models: results.map(r => r.model).filter(Boolean) } : null;
}
