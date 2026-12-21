// Regressions for the Dec 19-20 clip failures:
//  1. local ffmpeg aborted a clip when the slice's AAC track ended early or was damaged
//  2. a clip whose best slice never downloaded was handed to ffmpeg with an undefined input
//  3. a long video discovered from the file header switched to slices, but the sliced marker was lost
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { localCutToFile, isAudioDecodeError } from '../lib/render.js';
import { planSlices, sliceFor } from '../lib/slices.js';
import ffmpegStatic from 'ffmpeg-static';

const FF = ffmpegStatic;
const PROBE = ['/usr/bin/ffprobe', '/usr/local/bin/ffprobe'].find(existsSync) || '';
const dir = mkdtempSync(join(tmpdir(), 'clipfail-'));

// One damaged AAC packet (354 bytes) taken from the tail of a production slice whose audio track
// stopped early. Decoding it fails with "Input buffer exhausted before END element found".
// Audio sample only, with all source metadata stripped.
const BAD_AAC_M4A = 'AAAAHGZ0eXBNNEEgAAACAE00QSBpc29taXNvMgAAAtltb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAAGAABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACKHRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAAGAAAAAAAAAAAAAAAAQEAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAABgAAAAAAAEAAAAAAaBtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAKxEAAAD/lXEAAAAAAAtaGRscgAAAAAAAAAAc291bgAAAAAAAAAAAAAAAFNvdW5kSGFuZGxlcgAAAAFLbWluZgAAABBzbWhkAAAAAAAAAAAAAAAkZGluZgAAABxkcmVmAAAAAAAAAAEAAAAMdXJsIAAAAAEAAAEPc3RibAAAAHVzdHNkAAAAAAAAAAEAAABlbXA0YQAAAAAAAAABAAAAAAAAAAAAAgAQAAAAAKxEAAAAAABBZXNkcwAAAAADgICAMAABAASAgIAiQBUAAAAAAd1aAAHdWgWAgIAQEhAAAAAAAAAAAAAAAAAAAAaAgIABAgAAABhzdHRzAAAAAAAAAAEAAAABAAAD/gAAABxzdHNjAAAAAAAAAAEAAAABAAAAAQAAAAEAAAAUc3RzegAAAAAAAAFiAAAAAQAAABRzdGNvAAAAAAAAAAEAAAMFAAAAGnNncGQBAAAAcm9sbAAAAAIAAAAB//8AAAAcc2JncAAAAAByb2xsAAAAAQAAAAEAAAABAAAAPXVkdGEAAAA1bWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAbWRpcmFwcGwAAAAAAAAAAAAAAAAIaWxzdAAAAAhmcmVlAAABam1kYXQhGpTlmo8PYsBYqDM3RQmURJVqKjQghQX3NlRglkHMFnlqinvAGJ29mPWF7on977FZ2sE8WPuD3lySCeFYHSNAeKkcnRgLZnF57UOl2tLUZNX168iskIMlV89p6hXOlXrMjKs6Vm1OIWtoqyKx9jUocVci5PbfZYnlXk46A2ABaHUQYkPZZe3r58agqwmtup09RURYiWK+N6VFnslHbTtKe2XbPVNX2UC4wGNNJ2TynnXa0oGGDuZwdB4UihkBkRCIKF7dF3+XqnsqqB3thCQSM1GgWpEBMBDAUR6BndX65Q219LkmmbGS7typVz7kYLEhvNKAVytgcME6EDHTlWSLIFV7xhFKFpGLrL8FNHIAPtURKhKtBjkt1seOtidz2Slu87bRWElOeeAG8sAB5wepwWeP2epL2bY0VL1a4+3bLjlf4WhgNCmneU2pBkDePMb4jmV5fhuxfjfwCMuFLBAenh4=';

function streams(file) {
  return execFileSync(PROBE, ['-v', 'error', '-show_entries', 'stream=codec_type,duration', '-of', 'csv=p=0', file]).toString().trim().split('\n');
}
function meanVolume(file) {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-map', '0:a:0', '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8' });
  return Number((String(r.stderr).match(/mean_volume: (-?[\d.]+)/) || [])[1]);
}

test('recognises AAC decode failures', () => {
  assert.ok(isAudioDecodeError('[aac @ 0x1] Input buffer exhausted before END element found'));
  assert.ok(isAudioDecodeError('Decode error rate 1 exceeds maximum 0.666667'));
  assert.ok(!isAudioDecodeError('No such file or directory'));
});

test('local cut survives a segment whose only audio packet is damaged (silent audio fallback)', { skip: !FF || !PROBE }, async () => {
  const bad = join(dir, 'bad.m4a');
  writeFileSync(bad, Buffer.from(BAD_AAC_M4A, 'base64'));
  const src = join(dir, 'damaged.mp4');
  execFileSync(FF, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=40',
    '-i', bad, '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'copy', '-t', '30', src]);
  // confirm the fixture really breaks a plain encode
  let broke = false;
  try { execFileSync(FF, ['-y', '-hide_banner', '-loglevel', 'error', '-ss', '1', '-i', src, '-t', '10', '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac', join(dir, 'plain.mp4')], { stdio: 'pipe' }); } catch { broke = true; }
  assert.ok(broke, 'fixture should make a plain encode fail');
  const out = join(dir, 'clip.mp4');
  await localCutToFile({ src, out, start: 1, length: 10, caption: '', vertical: true, opts: { direct: true } });
  const s = streams(out);
  assert.ok(s.some(x => x.startsWith('video')), 'video stream');
  assert.ok(s.some(x => x.startsWith('audio')), 'audio stream (silent fallback)');
  const vdur = Number(s.find(x => x.startsWith('video')).split(',')[1]);
  assert.ok(vdur > 9.5 && vdur < 10.6, 'video length ' + vdur);
});

test('healthy audio is kept unchanged', { skip: !FF || !PROBE }, async () => {
  const src = join(dir, 'good.mp4');
  execFileSync(FF, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30:duration=20',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=20', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-shortest', src]);
  const out = join(dir, 'good_clip.mp4');
  await localCutToFile({ src, out, start: 2, length: 10, caption: '', vertical: true, opts: { direct: true } });
  const mv = meanVolume(out);
  assert.ok(mv > -40, 'audio should still be audible, mean ' + mv);
});

test('a clip in a missing slice is only covered by a downloaded slice that contains it', () => {
  const plan = planSlices(2383, 30);
  const files = new Map([[0, 'a'], [5, 'b'], [6, 'c']]);
  const sl = sliceFor(plan.slices, 600, 30);
  assert.equal(files.has(sl.k), false);
  const alt = plan.slices.filter(x => files.get(x.k) && x.start <= 600.01 && 630 <= x.end + 0.01);
  assert.equal(alt.length, 0);
  const alt2 = plan.slices.filter(x => files.get(x.k) && x.start <= 1810.01 && 1840 <= x.end + 0.01);
  assert.ok(alt2.length >= 1);
});

test('route keeps the sliced marker and never passes an undefined slice file to ffmpeg', () => {
  const src = readFileSync(new URL('../app/api/generate/route.js', import.meta.url), 'utf8');
  assert.ok(src.includes("u && typeof u === 'object' && u.sliced"), 'sliced marker preserved through the source wrapper');
  assert.ok(src.includes('if (files.get(sl.k)) return { file: files.get(sl.k), rel: sl.rel };'), 'missing slice handled');
  assert.ok(src.includes('did not finish downloading'));
});

test('local cut with captions survives damaged AAC + missing drawtext ordering', { skip: !FF || !PROBE }, async () => {
  const srcPath = join(dir, 'damaged.mp4');
  if (!existsSync(srcPath)) return;
  const out = join(dir, 'clip_captioned.mp4');
  await localCutToFile({ src: srcPath, out, start: 1, length: 10, caption: 'BORGO DE VERDAD', vertical: true, opts: { direct: true } });
  const s = streams(out);
  assert.ok(s.some(x => x.startsWith('video')), 'video stream');
  assert.ok(s.some(x => x.startsWith('audio')), 'audio stream (silent fallback)');
  const renderSrc = readFileSync(new URL('../lib/render.js', import.meta.url), 'utf8');
  assert.ok(
    renderSrc.indexOf('if (!opts.noText && isMissingDrawtext(err))') < renderSrc.indexOf('if (isAudioDecodeError(err))'),
    'missing drawtext fallback must run before audio-decode repair'
  );
});
