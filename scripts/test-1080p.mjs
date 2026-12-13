// 1080p output like OpusClip: 1080x1920 (9:16), 1080x1080 (1:1), 1920x1080 (16:9).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cutJob, outputSize, upgradeCrop, localCutToFile } from '../lib/render.js';
import { cropFromFace } from '../lib/face.js';
import { renderParams } from '../lib/captionTemplates.js';

const SYS = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(existsSync) || '';
const PROBE = ['/usr/bin/ffprobe', '/usr/local/bin/ffprobe'].find(existsSync) || '';

const tw = [{ w: 'hello', a: 0.2, b: 1 }, { w: 'there', a: 1, b: 2 }, { w: 'everyone', a: 2, b: 3 }];
const OLD_CROP = 'scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280:x=(iw-720)*0.300:y=(ih-1280)/5';

test('output canvas is 1080p for every format', () => {
  assert.deepEqual(outputSize(true, 'shorts_9_16'), [1080, 1920]);
  assert.deepEqual(outputSize(false, 'square_1_1'), [1080, 1080]);
  assert.deepEqual(outputSize(false, 'landscape_16_9'), [1920, 1080]);
});

test('commands use the 1080p canvas and scale text by 1.5, never the old 720 canvas', () => {
  const cases = [
    [true, { format: 'shorts_9_16' }, 'crop=1080:1920'],
    [true, { format: 'shorts_9_16', bg: 'split' }, 'scale=1080:960'],
    [true, { format: 'shorts_9_16', bg: 'blur' }, 'scale=1080:-2'],
    [true, { format: 'shorts_9_16', bg: 'black' }, 'pad=1080:1920'],
    [true, { format: 'shorts_9_16', userCrop: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 } }, 'scale=1080:1920:force_original_aspect_ratio=decrease'],
    [false, { format: 'square_1_1' }, 'crop=1080:1080'],
    [false, { format: 'landscape_16_9' }, 'pad=1920:1080'],
  ];
  for (const [v, o, want] of cases) {
    const cmd = cutJob('u', 0, 5, 'Hook text', v, { watermark: true, hook: 'Watch this', timedWords: tw, wordCaptions: true, ...renderParams('bold_pop'), ...o }).ffmpeg_command;
    assert.ok(cmd.includes(want), JSON.stringify(o) + ' -> ' + cmd);
    assert.doesNotMatch(cmd, /720:1280|720:-2|scale=1280:-2|1280:720/, JSON.stringify(o));
    assert.match(cmd, /fontsize=96/, 'caption font scaled 64 -> 96');
  }
});

test('old 720x1280 face crops (saved clips, older tabs) are upgraded to 1080x1920', () => {
  assert.equal(upgradeCrop(OLD_CROP), 'scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:x=(iw-1080)*0.300:y=(ih-1920)/5');
  const cmd = cutJob('u', 0, 5, '', true, { format: 'shorts_9_16', crop: OLD_CROP }).ffmpeg_command;
  assert.match(cmd, /crop=1080:1920:x=\(iw-1080\)\*0\.300:y=\(ih-1920\)\/5/);
  assert.match(cropFromFace(null, true), /1080:1920/);
  assert.match(cropFromFace({ x: 30, y: 20, w: 100, h: 100 }, true), /x=\(iw-1080\)\*0\.300:y=\(ih-1920\)/);
});

test('local ffmpeg renders real 1080p files (standard, split, square, landscape) with overlays', { skip: !SYS || !PROBE }, async () => {
  const prev = process.env.FFMPEG_PATH;
  process.env.FFMPEG_PATH = SYS;
  const dir = mkdtempSync(join(tmpdir(), 'p1080-'));
  try {
    const SRC = join(dir, 'src.mp4');
    execFileSync(SYS, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=5', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=5', '-shortest', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', SRC]);
    const combos = [
      ['standard', true, { format: 'shorts_9_16', ...renderParams('bold_pop') }, 1080, 1920],
      ['split', true, { format: 'shorts_9_16', bg: 'split', ...renderParams('bold_pop') }, 1080, 1920],
      ['fit-blur', true, { format: 'shorts_9_16', bg: 'blur' }, 1080, 1920],
      ['old-crop', true, { format: 'shorts_9_16', crop: OLD_CROP }, 1080, 1920],
      ['manual-crop', true, { format: 'shorts_9_16', userCrop: { x: 0.2, y: 0.1, w: 0.6, h: 0.8 } }, 1080, 1920],
      ['square', false, { format: 'square_1_1' }, 1080, 1080],
      ['landscape', false, { format: 'landscape_16_9' }, 1920, 1080],
    ];
    for (const [name, v, o, w, h] of combos) {
      const out = join(dir, name + '.mp4');
      await localCutToFile({ src: SRC, out, start: 0.5, length: 3, caption: 'Test hook', vertical: v, opts: { watermark: true, hook: 'Watch this now', timedWords: tw, wordCaptions: true, credit: 'Clip from @test', progress: true, ...o } });
      const info = JSON.parse(execFileSync(PROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,codec_name,sample_aspect_ratio', '-of', 'json', out]).toString());
      const s = info.streams[0];
      assert.equal(s.width + 'x' + s.height, w + 'x' + h, name);
      assert.equal(s.codec_name, 'h264', name);
      const [sarN, sarD] = String(s.sample_aspect_ratio || '1:1').split(':').map(Number); assert.ok(Math.abs(sarN / sarD - 1) < 0.01, name + ' SAR ' + s.sample_aspect_ratio);
      const dur = Number(JSON.parse(execFileSync(PROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', out]).toString()).format.duration);
      assert.ok(dur > 2.5 && dur < 3.5, name + ' duration ' + dur);
      assert.ok(statSync(out).size > 50_000, name + ' too small');
      // Frame check: decode one frame at t=1.5 and confirm its size and that it is not blank.
      const raw = execFileSync(SYS, ['-v', 'error', '-ss', '1.5', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 64 << 20 });
      assert.equal(raw.length, w * h, name + ' frame size');
      let sum = 0, sum2 = 0;
      for (let i = 0; i < raw.length; i += 7) { sum += raw[i]; sum2 += raw[i] * raw[i]; }
      const n = Math.ceil(raw.length / 7), mean = sum / n, sd = Math.sqrt(sum2 / n - mean * mean);
      assert.ok(sd > 10, name + ' frame looks blank (sd ' + sd.toFixed(1) + ')');
      execFileSync(SYS, ['-y', '-v', 'error', '-ss', '1.5', '-i', out, '-frames:v', '1', '/workspace/vac-opus-qa/frame_1080_' + name + '.png']);
      console.log(name, w + 'x' + h, dur.toFixed(2) + 's', (statSync(out).size / 1024).toFixed(0) + ' KB');
    }
    // Overlays were really burned in: the watermarked standard frame differs from a no-text render.
    const plain = join(dir, 'plain.mp4');
    await localCutToFile({ src: SRC, out: plain, start: 0.5, length: 3, caption: '', vertical: true, opts: { format: 'shorts_9_16', watermark: false, noText: true } });
    const a = execFileSync(SYS, ['-v', 'error', '-ss', '1.5', '-i', join(dir, 'standard.mp4'), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 64 << 20 });
    const b = execFileSync(SYS, ['-v', 'error', '-ss', '1.5', '-i', plain, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 64 << 20 });
    let diff = 0;
    for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 40) diff++;
    assert.ok(diff > 2000, 'captions/hook/watermark visible, changed pixels ' + diff);
  } finally {
    if (prev === undefined) delete process.env.FFMPEG_PATH; else process.env.FFMPEG_PATH = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});
