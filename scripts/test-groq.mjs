// Groq clip scorer: free-tier limits, model rotation, 429 handling, windowing, output contract.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
process.env.GROQ_API_KEY = 'test-groq-not-real';

const { scoreWithGroq, groqChat, parseRetryAfter, estTokens, _resetGroqForTests, GROQ_MODELS } = await import('../lib/groq.js');
const { transcriptWindows, buildScorePrompt, normalizeClips } = await import('../lib/scoreprompt.js');

const realFetch = globalThis.fetch;
let calls = [];
let handler = null;
function mock(fn) {
  handler = fn;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.groq.com/')) return realFetch(url, init);
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body, auth: init.headers.Authorization });
    return fn(body, calls.length);
  };
}
const ok = (content, usage = { prompt_tokens: 3000, completion_tokens: 500 }) =>
  new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage }), { status: 200 });
const rate = (retryAfter) => new Response(JSON.stringify({ error: { message: 'Rate limit reached' } }), { status: 429, headers: retryAfter != null ? { 'retry-after': String(retryAfter) } : {} });
const clipJson = (starts) => JSON.stringify({ clips: starts.map((s, i) => ({ title: 'T' + i, hook: 'h', hooks: ['a', 'b', 'c'], caption: 'c', hashtags: '#a', score: 90 - i, startSec: s, endSec: s + 30, reason: 'r', reasons: { hook: 'x', pacing: 'y', clarity: 'z', emotion: 'w' } })) });

// A talky transcript: about `minutes` of speech, ~14 words per 4s.
function transcript(minutes) {
  const segments = [];
  for (let t = 0; t < minutes * 60; t += 4) segments.push({ start: t, end: t + 3.8, text: `line ${t} ` + 'word '.repeat(12).trim() });
  return { text: segments.map(s => s.text).join(' '), segments };
}
const opts = { videoUrl: 'https://youtu.be/x', format: 'shorts_9_16', style: 'viral', length: 30 };

beforeEach(() => { calls = []; _resetGroqForTests(); });
test.after(() => { globalThis.fetch = realFetch; });

test('parseRetryAfter reads seconds and Groq duration strings', () => {
  assert.equal(parseRetryAfter('2'), 2000);
  assert.equal(parseRetryAfter('7.66s'), 7660);
  assert.equal(parseRetryAfter('2m59.56s'), 179560);
  assert.equal(parseRetryAfter('1h2m3s'), 3723000);
  assert.equal(parseRetryAfter(null), null);
  assert.equal(parseRetryAfter('soon'), null);
});

test('picks come back in the same JSON contract, ranked, from the first free model', async () => {
  mock(() => ok(clipJson([40, 200, 120])));
  const r = await scoreWithGroq(transcript(10), { ...opts, count: 3 });
  assert.deepEqual(r.clips.map(c => c.startSec), [40, 200, 120]);
  assert.equal(r.clips[0].score, 90);
  assert.equal(r.clips[0].reasons.hook, 'x');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.model, GROQ_MODELS[0]);
  assert.equal(calls[0].body.response_format.type, 'json_object');
  assert.match(calls[0].body.messages[0].content, /\[00:40\] line 40/);
  assert.match(calls[0].body.messages[0].content, /pick the 3 best self-contained moments of about 30 seconds/);
});

test('every request fits the free tier minute cap (prompt + max tokens < 8000), for any length and clip count', async () => {
  mock(() => ok(clipJson([10])));
  for (const [min, count] of [[5, 1], [10, 4], [30, 8], [120, 8], [180, 1]]) {
    calls = []; _resetGroqForTests();
    await scoreWithGroq(transcript(min), { ...opts, count });
    assert.ok(calls.length >= 1 && calls.length <= 3, `${min}min x${count}: ${calls.length} calls`);
    for (const c of calls) {
      const total = estTokens(c.body.messages[0].content) + c.body.max_completion_tokens;
      assert.ok(total < 8000, `${min}min x${count}: ${total} tokens`);
    }
  }
});

test('a 429 on one model moves on to the next; a cooling model is not retried straight away', async () => {
  mock((b) => (b.model === GROQ_MODELS[0] ? rate(30) : ok(clipJson([60]))));
  const r = await scoreWithGroq(transcript(8), { ...opts, count: 1 });
  assert.equal(r.clips[0].startSec, 60);
  assert.deepEqual(calls.map(c => c.body.model), [GROQ_MODELS[0], GROQ_MODELS[1]]);
  calls = [];
  await scoreWithGroq(transcript(8), { ...opts, count: 1 });
  assert.equal(calls.length, 1);
  assert.notEqual(calls[0].body.model, GROQ_MODELS[0], 'first model is skipped while cooling');
});

test('when every model is rate limited for a long time we return null quickly instead of throwing or waiting', async () => {
  mock(() => rate(3600));
  const t0 = Date.now();
  const r = await scoreWithGroq(transcript(8), { ...opts, count: 2 });
  assert.equal(r, null);
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(calls.length, GROQ_MODELS.length);
  calls = [];
  assert.equal(await scoreWithGroq(transcript(8), { ...opts, count: 2 }), null);
  assert.equal(calls.length, 0, 'no calls while daily-limit cooldowns are active');
});

test('a short rate limit is waited out when it fits the time budget', async () => {
  let n = 0;
  mock(() => (++n <= GROQ_MODELS.length ? rate(1) : ok(clipJson([20]))));
  const r = await scoreWithGroq(transcript(8), { ...opts, count: 1 });
  assert.equal(r.clips[0].startSec, 20);
  assert.equal(calls.length, GROQ_MODELS.length + 1);
});

test('a ~40s free-tier window gives up fast by default but is waited out on the retry (maxWaitMs)', async () => {
  let n = 0;
  mock(() => (++n <= GROQ_MODELS.length ? rate(16) : ok(clipJson([20]))));
  const t0 = Date.now();
  assert.equal(await scoreWithGroq(transcript(8), { ...opts, count: 1 }), null, 'default: no 16s wait');
  assert.ok(Date.now() - t0 < 3000);
  const t1 = Date.now();
  const r = await scoreWithGroq(transcript(8), { ...opts, count: 1, maxWaitMs: 20000, timeoutMs: 50000 });
  assert.equal(r.clips[0].startSec, 20, 'retry waits for the window and scores');
  assert.ok(Date.now() - t1 > 14000, 'it really waited');
});

test('unusable answers (bad JSON, empty clips) fall through to the next model', async () => {
  mock((b) => (b.model === GROQ_MODELS[0] ? ok('Sorry, I cannot do that') : b.model === GROQ_MODELS[1] ? ok('{"clips":[]}') : ok(clipJson([50]))));
  const r = await scoreWithGroq(transcript(8), { ...opts, count: 1 });
  assert.equal(r.clips[0].startSec, 50);
  assert.equal(calls.length, 3);
});

test('server errors and network failures never throw', async () => {
  mock(() => new Response('boom', { status: 503 }));
  assert.equal(await scoreWithGroq(transcript(8), { ...opts, count: 1 }), null);
  _resetGroqForTests();
  mock(() => { throw new Error('socket hang up'); });
  assert.equal(await scoreWithGroq(transcript(8), { ...opts, count: 1 }), null);
});

test('invented times outside the transcript are dropped and overlapping picks are de-duplicated', async () => {
  mock(() => ok(clipJson([9000, 100, 110, 300])));
  const r = await scoreWithGroq(transcript(10), { ...opts, count: 3 });
  assert.deepEqual(r.clips.map(c => c.startSec), [100, 300]); // 9000 invented, 110 overlaps 100
});

test('long videos are scored in at most three windows, spread across the video, and merged', async () => {
  mock((b) => {
    const first = Number(b.messages[0].content.match(/\[(\d+):(\d\d)\]/).slice(1).reduce((m, s, i) => (i ? m * 60 + Number(s) : Number(s)), 0));
    return ok(clipJson([first + 8]));
  });
  const r = await scoreWithGroq(transcript(240), { ...opts, count: 4 });
  assert.equal(calls.length, 3);
  const firsts = calls.map(c => c.body.messages[0].content.match(/\[(\d+):(\d\d)\]/).slice(1).reduce((m, s, i) => (i ? m * 60 + Number(s) : Number(s)), 0)).sort((a, b) => a - b);
  assert.equal(firsts[0], 0);
  assert.ok(firsts[2] > 3 * 3600, 'last window is near the end of a 4h transcript');
  assert.equal(r.clips.length, 3);
});

test('no key or no transcript text: nothing is called', async () => {
  mock(() => ok(clipJson([5])));
  assert.equal(await scoreWithGroq({ text: '', segments: [] }, { ...opts, count: 1 }), null);
  const k = process.env.GROQ_API_KEY; delete process.env.GROQ_API_KEY;
  assert.equal(await scoreWithGroq(transcript(5), { ...opts, count: 1 }), null);
  process.env.GROQ_API_KEY = k;
  assert.equal(calls.length, 0);
});

test('untimed transcripts still work (text only, no [mm:ss] markers)', async () => {
  mock(() => ok(clipJson([0])));
  const r = await scoreWithGroq({ text: 'hello world '.repeat(500), segments: [] }, { ...opts, count: 1 });
  assert.equal(r.clips.length, 1);
  assert.doesNotMatch(calls[0].body.messages[0].content, /\[00:/);
});

test('groqChat for the AI tools: no JSON mode (arrays allowed), oversize requests refused locally', async () => {
  mock(() => ok('["a","b"]'));
  const r = await groqChat({ prompt: 'Make hooks', maxTokens: 500, json: false, accept: t => t.startsWith('[') });
  assert.equal(r.ok, true);
  assert.equal(calls[0].body.response_format, undefined);
  const big = await groqChat({ prompt: 'x'.repeat(30000), maxTokens: 1000 });
  assert.equal(big.ok, false);
  assert.equal(big.status, 413);
  assert.equal(calls.length, 1);
});

test('shared prompt keeps the original contract and score normalisation', () => {
  const p = buildScorePrompt({ transcriptText: '[00:01] hi\n', timed: true, count: 2, length: 20, videoUrl: 'u', format: 'f', style: 's' });
  assert.match(p, /pick the 2 best self-contained moments of about 20 seconds/);
  assert.match(p, /"endSec":<startSec \+ 20>/);
  assert.match(p, /startSec MUST be a second where a sentence begins/);
  const [c] = normalizeClips([{ startSec: '-4', score: 8, reasons: { hook: '  x  ' } }, null, 'junk']);
  assert.equal(c.startSec, 0);
  assert.equal(c.score, 80);
  assert.deepEqual(c.reasons, { hook: 'x' });
  assert.equal(transcriptWindows(transcript(1), 100000).length, 1);
});
