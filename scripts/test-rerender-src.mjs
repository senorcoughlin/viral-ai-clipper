// Regressions for the Dec 31 Studio re-render failures on long (sliced) YouTube videos:
//  1. a sliced run never stored a whole-source copy, so /api/rerender handed RenderIO the plain
//     YouTube link -> "(in_video): The video couldn't be downloaded."; the run now remembers each
//     clip's own segment and the re-render uses the one covering the requested range
//  2. ~210 MB of light slices stayed in /tmp while the 1080p/720p cuts downloaded -> ENOSPC -> 480p
import { db } from './fake-kv.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MockAgent, setGlobalDispatcher, getGlobalDispatcher } from 'undici';
import { recordClipSources, coveringClipSources, findClipSource, pruneSlicesForClips, CLIP_SRC_KEY } from '../lib/clipsrc.js';

const SEG = (n) => `https://abc123.public.blob.vercel-storage.com/segments/${n}.mp4`;

test('records clip segments per video and finds the one covering a range (best format first)', async () => {
  db.clear();
  await recordClipSources('vidA', [
    { blob: SEG('a480'), from: 98.5, to: 160, fmt: '480', at: 3 },
    { blob: SEG('a1080'), from: 99.2, to: 160, fmt: '1080', at: 1 },
    { blob: 'not-a-url', from: 0, to: 10 },
  ]);
  await recordClipSources('vidA', [{ blob: SEG('b720'), from: 400, to: 430, fmt: '720', at: 5 }]);
  const stored = JSON.parse(db.get(CLIP_SRC_KEY('vidA')));
  assert.equal(stored.list.length, 3, 'invalid entry dropped, lists merged');
  const c = coveringClipSources(stored.list, 100, 60);
  assert.equal(c[0].blob, SEG('a1080'));
  assert.equal(c[0].rel, 0.8);
  assert.equal(coveringClipSources(stored.list, 95, 60).length, 0, 'trim reaching before the cut is not covered');
  assert.equal(coveringClipSources(stored.list, 100, 61).length, 0, 'trim reaching past the cut is not covered');
  const f = await findClipSource('vidA', 100, 30, { exists: async (u) => u !== SEG('a1080') });
  assert.equal(f.blob, SEG('a480'), 'skips a copy that no longer exists');
  assert.equal(f.rel, 1.5);
  assert.equal(await findClipSource('vidB', 100, 30), null);
  assert.equal(await findClipSource(null, 100, 30), null);
});

test('list is capped and re-recording the same blob does not duplicate it', async () => {
  db.clear();
  for (let i = 0; i < 70; i++) await recordClipSources('vidC', [{ blob: SEG('c' + i), from: i * 10, to: i * 10 + 5, fmt: '1080', at: i }]);
  await recordClipSources('vidC', [{ blob: SEG('c69'), from: 690, to: 695, fmt: '1080', at: 100 }]);
  const list = JSON.parse(db.get(CLIP_SRC_KEY('vidC'))).list;
  assert.equal(list.length, 60);
  assert.equal(list.filter(x => x.blob === SEG('c69')).length, 1);
});

test('prunes light slices no picked clip needs, plus the transcription audio', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prune-'));
  const slices = []; const files = new Map();
  for (let k = 0; k < 12; k++) {
    slices.push({ k, start: k * 360, end: k * 360 + 420 });
    const f = path.join(dir, `s${k}.mp4`); await fs.writeFile(f, 'x'); files.set(k, f);
  }
  files.delete(7); // never downloaded
  const audio = path.join(dir, 'audio.mp3'); await fs.writeFile(audio, 'a');
  const sliced = { plan: { slices }, files };
  // clip at 1500 -> slice 4 (1440-1860); clip at 2560 -> best slice 7 missing, slice 6 (2160-2580) covers it
  const r = await pruneSlicesForClips(sliced, [1500, 2560], 15, { extra: [audio] });
  assert.deepEqual([...sliced.files.keys()].sort((a, b) => a - b), [4, 6]);
  assert.equal(r.removed, 9);
  assert.ok(existsSync(path.join(dir, 's4.mp4')) && existsSync(path.join(dir, 's6.mp4')));
  assert.ok(!existsSync(path.join(dir, 's0.mp4')) && !existsSync(audio));
  await fs.rm(dir, { recursive: true, force: true });
});

test('segmentToBlob callers get the raw blob URL to remember', async () => {
  const src = await fs.readFile(new URL('../lib/localprep.js', import.meta.url), 'utf8');
  assert.equal((src.match(/blobUrl: blob\.url/g) || []).length, 2);
  const gen = await fs.readFile(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.match(gen, /clipSrcs \|\|= \[\]\)\.push\(\{ blob: seg\.blobUrl, from: start - seg\.offset/);
  assert.match(gen, /recordClipSources\(ytId, ctx\.clipSrcs\)/);
  assert.match(gen, /maxWaitMs: waitMs, timeoutMs: waitMs \+ 35000/, 'scoring retry waits out a short Groq window');
  assert.ok(gen.indexOf('const canHop') < gen.indexOf('maxWaitMs: waitMs'), 'canHop is defined before the retry uses it');
  assert.ok(gen.indexOf('pruneSlicesForClips(ctx.sliced') < gen.indexOf('fetchHqClip({ hq: c._hq'), 'prune runs before the HQ cuts download');
});

test('/api/rerender renders a sliced YouTube clip from its saved segment, not the YouTube link', async () => {
  db.clear();
  process.env.RENDERIO_API_KEY = 'fake-rio';
  process.env.BLOB_READ_WRITE_TOKEN = 'vercel_blob_rw_abc123_fakefakefake';
  const yid = 'LSKR1NUtAM4';
  await recordClipSources(yid, [{ blob: SEG('lskr0'), from: 366.4, to: 429, fmt: '1080' }]);
  const agent = new MockAgent(); agent.disableNetConnect();
  const prev = getGlobalDispatcher(); setGlobalDispatcher(agent);
  agent.get('https://vercel.com').intercept({ path: /\/api\/blob/, method: 'GET' }).reply(200, (o) => ({
    url: SEG('lskr0'), downloadUrl: SEG('lskr0'), pathname: 'segments/lskr0.mp4', size: 1, uploadedAt: new Date().toISOString(), contentType: 'video/mp4', contentDisposition: '', cacheControl: '' })).persist();
  const sentToRio = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init) => {
    if (String(u).startsWith('https://renderio.dev/')) { sentToRio.push(String(init?.body || '')); return new Response('{"error":"stop here"}', { status: 400 }); }
    return realFetch(u, init);
  };
  try {
    const { POST } = await import('../app/api/rerender/route.js');
    const req = new Request('https://viralaiclipper.com/api/rerender', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' },
      body: JSON.stringify({ source: 'https://www.youtube.com/watch?v=' + yid, startSec: 369, endSec: 429, format: 'shorts_9_16', words: [{ w: 'hi', a: 0, b: 1 }] }) });
    const res = await POST(req);
    await res.json();
    assert.ok(sentToRio.length >= 1, 'RenderIO was called');
    const body = sentToRio[0];
    assert.ok(body.includes('segments/lskr0.mp4'), 'renders from the saved segment');
    assert.ok(!body.includes('youtube.com'), 'never hands RenderIO the YouTube link');
    assert.match(body, /-ss 2\.6 /, 'seeks to the clip start inside the segment');
    assert.match(body, /input_files/, 'segment is a direct file input');
  } finally { globalThis.fetch = realFetch; setGlobalDispatcher(prev); await agent.close(); }
});
