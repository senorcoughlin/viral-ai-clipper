import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
const start = src.indexOf('      const segsT = ctx.transcript?.segments || [];');
const end = src.indexOf('      // Only a real scoring failure is alert-worthy;', start);
assert.ok(start >= 0 && end > start);

async function run({ initial = false, gemini = false, retry = 'ok', elapsed = 64000, canHop = true, key = true } = {}) {
  const calls = [];
  let metered = 0;
  const clip = { startSec: 20, score: 80 };
  const segments = [0, 1200].map(start => ({ start, end: start + 1100 + (start ? 800 : 0), text: 'hello' }));
  const context = {
    ctx: { transcript: { text: 'hello', segments }, sourceSec: 3200 },
    media: null, whole: false, videoUrl: 'u', clipFormat: 'f', aiStyle: 's', clipLength: 30, count: 1,
    reqStart: Date.now() - elapsed, startedAt: Date.now() - 280000, canHop,
    process: { env: key ? { GROQ_API_KEY: 'test' } : {} },
    console: { log() {}, warn() {} },
    meterGroq() { metered++; },
    async scoreWithGroq(_tr, opts) {
      calls.push(opts);
      if (calls.length === 1) return initial ? { clips: [clip], usage: [{}] } : null;
      if (retry === 'throw') throw new Error('retry failed');
      if (retry === 'ok') return { clips: [clip], usage: [{}] };
      return null;
    },
    async scoreWithGemini() { return gemini ? { clips: [{ startSec: 100, score: 70 }] } : null; },
    async scoreMoments() { throw new Error('unexpected short-video scoring'); },
  };
  const scored = await vm.runInNewContext(`(async () => { let scored = null;\n${src.slice(start, end)}\nreturn scored; })()`, context);
  return { scored, calls, metered };
}

test('long videos retry Groq with a longer wait when both scoring services fail', async () => {
  const r = await run();
  assert.equal(r.calls.length, 2);
  assert.equal(r.calls[1].maxWaitMs, 60000);
  assert.equal(r.calls[1].timeoutMs, 95000);
  assert.equal(r.scored.clips[0].startSec, 20);
  assert.equal(r.metered, 1);
});

test('long videos do not retry when Groq or Gemini already picked a clip', async () => {
  for (const opts of [{ initial: true }, { gemini: true }]) {
    const r = await run(opts);
    assert.equal(r.calls.length, 1);
    assert.equal(r.scored.clips.length, 1);
  }
});

test('long-video retry respects remaining time and leaves fallback intact on failure', async () => {
  for (const opts of [{ elapsed: 220000 }, { elapsed: 130000, canHop: false }, { key: false }]) {
    const r = await run(opts);
    assert.equal(r.calls.length, 1);
    assert.equal(r.scored, null);
  }
  const limited = await run({ elapsed: 100000, canHop: false });
  assert.ok(limited.calls[1].maxWaitMs <= 40000 && limited.calls[1].maxWaitMs > 39000);
  for (const retry of ['fail', 'throw']) {
    const r = await run({ retry });
    assert.equal(r.calls.length, 2);
    assert.equal(r.scored, null);
  }
});
