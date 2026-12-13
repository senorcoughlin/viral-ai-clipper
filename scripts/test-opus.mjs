// OpusClip-style studio: caption templates, virality breakdown, layouts and the split render.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CAPTION_TEMPLATES, templateById, generationParams, renderParams, isProTemplate, chunkWords, chunkAt, DEFAULT_TEMPLATE_ID } from '../lib/captionTemplates.js';
import { viralityBreakdown, rawSignals, rankClips, tagList, postText, tierOf } from '../lib/virality.js';
import { LAYOUTS, layoutBg, layoutFromBg, RENDER_BGS } from '../lib/layouts.js';
import { sanitizeBrand, sanitizePro, renderioCut } from '../lib/render.js';
import { trimWindow, clipWordsForWindow } from '../lib/editorMath.js';

const W = (s, t0 = 0, step = 0.3) => s.split(' ').map((w, i) => ({ w, a: +(t0 + i * step).toFixed(2), b: +(t0 + i * step + step - 0.02).toFixed(2) }));

test('caption templates: unique ids, valid packs, every look passes the server whitelists', () => {
  const ids = CAPTION_TEMPLATES.map(t => t.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(CAPTION_TEMPLATES.length >= 6);
  for (const t of CAPTION_TEMPLATES) {
    assert.ok(['', 'bold', 'podcast', 'gameplay'].includes(t.pack), t.id);
    assert.deepEqual(sanitizeBrand(t.brand), t.brand, t.id + ' brand is accepted as-is');
    if (t.pro) assert.deepEqual(sanitizePro(t.pro), t.pro, t.id + ' pro look is accepted as-is');
    assert.ok(t.tagline.length > 20 && t.name);
  }
  assert.equal(templateById('nope').id, DEFAULT_TEMPLATE_ID);
});

test('renderParams never sends Pro looks for free users', () => {
  const free = renderParams('neon_box', { isPro: false });
  assert.equal(free.pro, null);
  assert.equal(free.proLocked, true);
  assert.equal(free.brand.color, 'cyan');
  const pro = renderParams('neon_box', { isPro: true });
  assert.deepEqual(pro.pro, { capStyle: 'boxed' });
  assert.equal(pro.proLocked, false);
  const o = renderParams('bold_pop', { overrides: { color: 'pink', position: 'top', upper: false } });
  assert.deepEqual(o.brand, { color: 'pink', size: 'l', position: 'top', upper: false });
  assert.equal(isProTemplate('bold_pop'), false);
  assert.deepEqual(generationParams('lime_hype'), { pack: 'gameplay', brand: { color: 'lime', size: 'l', position: 'middle', upper: true } });
});

test('chunkWords groups like the renderer and chunkAt finds the active word', () => {
  const words = W('this is the very first video. all right then');
  const chunks = chunkWords(words, 3);
  assert.deepEqual(chunks.map(c => c.words.map(w => w.w).join(' ')), ['this is the', 'very first video.', 'all right then']);
  const at = chunkAt(chunks, words[4].a + 0.05);
  assert.equal(at.index, 1);
  assert.equal(at.chunk.words[at.activeWord].w, 'first');
  assert.equal(chunkAt(chunks, 99), null);
  assert.equal(chunkWords(words, 1).length, words.length);
});

test('virality breakdown is centered on the AI score and stays in 0-99', () => {
  const strong = { viralScore: 88, hook: 'Nobody tells you this', hashtags: '#money #ai #tips', words: W('Why does nobody tell you this? I lost a million dollars on one crazy mistake and you need to hear it.', 0, 0.35) };
  const b = viralityBreakdown(strong);
  assert.equal(b.total, 88);
  assert.deepEqual(b.parts.map(p => p.key), ['hook', 'flow', 'engagement', 'trend']);
  for (const p of b.parts) { assert.ok(p.score >= 1 && p.score <= 99); assert.ok(p.note); }
  const avg = b.parts.reduce((s, p) => s + p.score, 0) / 4;
  assert.ok(Math.abs(avg - 88) <= 2, 'average of parts tracks the total');
  const weak = rawSignals({ words: W('so um anyway we were just talking about stuff', 0, 0.5) });
  assert.ok(rawSignals(strong).hook > weak.hook);
  assert.equal(viralityBreakdown({ viralScore: 0 }).parts.every(p => p.score === 0), true);
  assert.equal(viralityBreakdown({ viralScore: 140 }).total, 99);
  assert.equal(tierOf(92).key, 'top');
  assert.equal(viralityBreakdown({ viralScore: 70, reasons: { hook: 'Starts mid-story' } }).parts[0].note, 'Starts mid-story');
});

test('rankClips sorts by score (stable) and post text is clean', () => {
  const r = rankClips([{ id: 'a', viralScore: 70 }, { id: 'b', viralScore: 91 }, { id: 'c', viralScore: 70 }]);
  assert.deepEqual(r.map(c => c.id), ['b', 'a', 'c']);
  assert.deepEqual(tagList('#ai, money #ai  #tips! x'), ['#ai', '#money', '#tips', '#x']);
  assert.equal(postText({ title: 'T', socialCaption: 'Watch this', hashtags: 'a b' }), 'T\n\nWatch this\n\n#a #b');
});

test('layouts map onto bg values the rerender route accepts', () => {
  for (const l of LAYOUTS) if (l.bg) assert.ok(RENDER_BGS.includes(l.bg));
  assert.equal(layoutBg('split', true), 'split');
  assert.equal(layoutBg('split', false), '');
  assert.equal(layoutFromBg('blur'), 'fit');
  assert.equal(layoutFromBg(''), 'fill');
});

test('trimWindow + clipWordsForWindow keep captions on the trimmed timeline', () => {
  const clip = { startSec: 100, endSec: 110, words: W('one two three four five six seven eight nine ten', 0, 1) };
  const w = trimWindow(clip, { inSec: 2, outSec: 8 });
  assert.deepEqual(w, { start: 102, end: 108, len: 6 });
  const words = clipWordsForWindow(clip.words, 2, 8);
  assert.equal(words[0].w, 'three');
  assert.equal(words[0].a, 0);
  assert.ok(words.every(x => x.a >= 0 && x.b <= 6.01));
  assert.deepEqual(trimWindow(clip, { inSec: 9, outSec: 9.5 }), { start: 107, end: 110, len: 3 }, 'keeps at least 3 seconds');
  assert.deepEqual(trimWindow(clip, { inSec: -5, outSec: 50 }), { start: 100, end: 110, len: 10 });
});

async function captureCommand(opts, len = 3) {
  const orig = globalThis.fetch;
  let body = null;
  globalThis.fetch = async (u, init) => { body = JSON.parse(init.body); throw new Error('captured'); };
  try { await renderioCut('https://example.com/v.mp4', 0, len, 'k', '', true, { wordCaptions: true, timedWords: W('this is a split layout test'), direct: true, ...opts }); } catch {}
  finally { globalThis.fetch = orig; }
  return body;
}

test('split layout stacks the two halves', async () => {
  const b = await captureCommand({ watermark: true, bg: 'split' });
  assert.match(b.ffmpeg_command, /vstack/);
  assert.match(b.ffmpeg_command, /crop=trunc\(iw\/4\)\*2:ih:0:0/);
});

const FF = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(existsSync) || '';
test('ffmpeg renders the split layout and every template look', { skip: !FF }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'opus-'));
  const SRC = join(dir, 'src.mp4');
  execFileSync(FF, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1280x720:rate=30:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', SRC]);
  const combos = [
    { bg: 'split', watermark: true },
    { bg: 'split', zoom: 'punch', watermark: false, userCrop: { x: 0.1, y: 0.1, w: 0.8, h: 0.6 } },
    ...CAPTION_TEMPLATES.map(t => ({ watermark: false, ...renderParams(t.id, { isPro: true }), proLocked: undefined })),
  ];
  for (const [i, c] of combos.entries()) {
    const { proLocked, ...opts } = c;
    const b = await captureCommand(opts, 3);
    const out = join(dir, 'o' + i + '.mp4');
    const cmd = b.ffmpeg_command.replace('{{in_video}}', SRC).replace('{{out_clip}}', out);
    const args = cmd.match(/"[^"]*"|\S+/g).map(a => a.replace(/^"|"$/g, ''));
    execFileSync(FF, ['-y', '-loglevel', 'error', ...args], { stdio: 'pipe' });
    assert.ok(statSync(out).size > 1000, 'combo ' + i + ' produced a file');
  }
});
