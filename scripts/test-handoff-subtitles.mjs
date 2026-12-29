import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';
import { startJobSubtitles, saveJobSubtitles } from '../lib/subtitle-handoff.js';
import { fetchSlices, planSlices, slicePendingKey } from '../lib/slices.js';

const transcript = { text: 'Hello world', segments: [{ start: 1, end: 1.5, text: 'Hello' }, { start: 1.5, end: 2, text: 'world' }] };
function env(result = transcript) {
  const m = new Map(); let fetches = 0;
  const deps = {
    enabled: () => true,
    get: async k => m.has(k) ? JSON.parse(m.get(k)) : null,
    set: async (k, v) => { m.set(k, JSON.stringify(v)); return true; },
    fetch: async () => { fetches++; return result; },
  };
  return { m, deps, fetches: () => fetches };
}
const videoUrl = 'https://www.youtube.com/watch?v=IkhjzYsvCmw';

test('subtitles survive multiple hand-offs without another fetch', async () => {
  const e = env(); const jobId = 'job12345';
  const a = {}; a.subsP = startJobSubtitles(a, { jobId, cont: null, videoUrl }, e.deps);
  assert.equal(e.m.size, 0);
  assert.equal(await saveJobSubtitles(a, jobId, 100, e.deps), true);
  for (let hop = 1; hop <= 3; hop++) {
    const c = {}; c.subsP = startJobSubtitles(c, { jobId, cont: { hops: hop }, videoUrl }, e.deps);
    assert.deepEqual(await c.subsP, transcript);
    assert.equal(await saveJobSubtitles(c, jobId, 100, e.deps), false);
  }
  assert.equal(e.fetches(), 1);
  const other = {};
  assert.deepEqual(await startJobSubtitles(other, { jobId: 'otherjob', cont: {}, videoUrl }, e.deps), transcript);
  assert.equal(e.fetches(), 2);
});

test('a normal run does not write hand-off subtitles', async () => {
  const e = env(); const a = {};
  a.subsP = startJobSubtitles(a, { jobId: 'job12345', cont: null, videoUrl }, e.deps);
  assert.deepEqual(await a.subsP, transcript);
  assert.equal(e.m.size, 0);
});

test('videos without subtitles are not fetched again on later hops', async () => {
  const e = env({ text: '', segments: [] });
  const a = {}; a.subsP = startJobSubtitles(a, { jobId: 'job12345', cont: null, videoUrl }, e.deps);
  await saveJobSubtitles(a, 'job12345', 100, e.deps);
  const c = {};
  assert.deepEqual(await startJobSubtitles(c, { jobId: 'job12345', cont: {}, videoUrl }, e.deps), { text: '', segments: [] });
  assert.equal(e.fetches(), 1);
});

test('unfinished subtitle fetch does not hold a hand-off and the next hop recovers', async () => {
  const e = env(); const a = { subsP: new Promise(() => {}), subsNeedsSave: true };
  assert.equal(await saveJobSubtitles(a, 'job12345', 10, e.deps), false);
  const c = {}; c.subsP = startJobSubtitles(c, { jobId: 'job12345', cont: {}, videoUrl }, e.deps);
  assert.deepEqual(await c.subsP, transcript);
  assert.equal(await saveJobSubtitles(c, 'job12345', 100, e.deps), true);
  const hq = { resumeHq: { clips: [{}] } };
  assert.deepEqual(await startJobSubtitles(hq, { jobId: 'unknownjob', cont: {}, videoUrl }, e.deps), { text: '', segments: [] });
  assert.equal(e.fetches(), 1);
});

test('subtitle cache failures do not break generation or hand-offs', async () => {
  const e = env();
  e.deps.set = async () => { throw new Error('redis down'); };
  const a = {}; a.subsP = startJobSubtitles(a, { jobId: 'job12345', cont: null, videoUrl }, e.deps);
  assert.equal(await saveJobSubtitles(a, 'job12345', 100, e.deps), false);
  assert.deepEqual(await a.subsP, transcript);
  e.deps.get = async () => { throw new Error('redis down'); };
  e.deps.fetch = async () => { throw new Error('provider down'); };
  assert.deepEqual(await startJobSubtitles({}, { jobId: 'job12345', cont: {}, videoUrl }, e.deps), { text: '', segments: [] });
});

function wav(sec) {
  const rate = 100, n = Math.round(sec * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  return b;
}

async function sliceRun(durations) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vac-short-'));
  const plan = planSlices(420, 30, 360);
  const kv = new Map(); let starts = 0;
  const base = {
    videoUrl: 'u', ytId: 'short', fmt: '240', plan, dir, minPullMs: 0,
    start: async () => { starts++; return 'progress'; },
    poll: async () => 'file',
    download: async (u, file) => { const b = wav(durations[Math.min(starts - 1, durations.length - 1)]); await fs.writeFile(file, b); return { size: b.length }; },
    upload: async () => 'blob',
    kvGet: async k => kv.get(k) || null,
    kvSet: async (k, v) => { kv.set(k, v); return true; },
  };
  return {
    run: jobId => fetchSlices({ ...base, jobId, deadline: Date.now() + 30000 }),
    count: () => starts,
    marker: () => kv.get(slicePendingKey('short', '240', plan, 0)),
    close: () => fs.rm(dir, { recursive: true, force: true }),
  };
}

test('identically truncated slices stop after two tries and later hops skip them', async () => {
  const r = await sliceRun([20]);
  try {
    const a = await r.run('jobA1234');
    assert.deepEqual(a.missing, [0]); assert.equal(a.stats.failed, 1);
    assert.equal(r.count(), 2);
    const b = await r.run('jobA1234');
    assert.deepEqual(b.missing, [0]); assert.equal(b.stats.failed, 1);
    assert.equal(r.count(), 2);
    await r.run('jobB1234');
    assert.equal(r.count(), 4, 'a new job gets its own attempts');
  } finally { await r.close(); }
});

test('a truncated slice can recover on retry', async () => {
  const r = await sliceRun([20, 420]);
  try {
    const a = await r.run('jobA1234');
    assert.deepEqual(a.missing, []); assert.equal(r.count(), 2);
  } finally { await r.close(); }
});

test('different truncated lengths keep the original three attempts', async () => {
  const r = await sliceRun([20, 30, 40]);
  try {
    const a = await r.run('jobA1234');
    assert.deepEqual(a.missing, [0]); assert.equal(r.count(), 3);
    assert.ok(!r.marker()?.shortJob);
  } finally { await r.close(); }
});
