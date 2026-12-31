export const maxDuration = 300;
export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { reportError } from '../../../lib/alerts';
import { put } from '@vercel/blob';
import { execFile } from 'child_process';
import { ffmpegPath } from '../../../lib/ffmpegbin';
import { promisify } from 'util';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';
const EXAMPLE_YT_ID = 'jNQXAC9IVRw';
import { flagOn } from '../../../lib/siteconfig';
import { checkLimit, clientIp, freeUsed, FREE_DAILY_LIMIT } from '../../../lib/ratelimit';
import { getEntitlement, consumeCredit, refundCredit } from '../../../lib/billing';
import { paidEmail } from '../../../lib/session';
import { renderioRun, renderioRunRetry, isTransientRenderioError, renderioCut, localCutToFile, isSourceUnavailableError, isRenderioUnavailable, shouldUseRenderio, markRenderioDown, sanitizeBrand, HLS_FLAGS } from '../../../lib/render';
import { renderioLeft, CAPACITY_MESSAGE } from '../../../lib/capacity';
import { toRenderUrl, isBlobUrl, toFetchable } from '../../../lib/media';
import { geminiGenerate } from '../../../lib/gemini';
import { scoreWithGroq } from '../../../lib/groq';
import { buildScorePrompt, normalizeClips } from '../../../lib/scoreprompt';
import { parseScoreJson } from '../../../lib/scoreparse';
import { newMeter, withMeter, meterGemini, meterGroq, meterWhisper, saveRun } from '../../../lib/metrics';

// Longest source we accept for a single-file pull. Sliced YouTube runs use processWindowSec
// (see lib/limits.js: first 2 hours free, full 3 hours paid) and process a bounded prefix instead of failing.
const SRC_KEY = (id) => `ysrc2:${id}`; // v2: higher-res sources (old keys point at 480p files)
const LONG_SEC = 40 * 60; // use 360p for long YouTube sources (smaller, faster to pull)
// Source resolution for YouTube downloads. A 9:16 crop of a 16:9 frame only keeps ~56% of the
// width, so a 480p source was being upscaled ~2.7x into the 720x1280 clip (soft, blocky).
// Pull 1080p when the file comfortably fits the function's /tmp and time budget, else 720p.
function ytSourceFormat(secs) {
  if (process.env.YT_DOWNLOAD_FORMAT) return process.env.YT_DOWNLOAD_FORMAT;
  if (!(secs > 0)) return '720';
  if (secs <= Number(process.env.YT_1080_MAX_SEC || 12 * 60)) return '1080';
  if (secs <= 30 * 60) return '720';
  if (secs <= LONG_SEC) return '480';
  return '360';
}
const YT_MAX_SOURCE_BYTES = Number(process.env.YT_MAX_SOURCE_MB || 250) * 1e6; // larger YouTube pulls step down a tier
const YT_MAX_FILE_BYTES = Number(process.env.YT_MAX_FILE_MB || 420) * 1e6; // /tmp is 512 MB; leave room for audio + cuts
const HANDOFF_AFTER_MS = Number(process.env.HANDOFF_AFTER_MS || 110000);
const RUN_BUDGET_MS = Number(process.env.RUN_BUDGET_MS || 270000); // stop cleanly before the 300s function limit
const WHOLE_TOO_LONG = (s) => `"Use whole video" works for videos up to 2 minutes, and this one is ${s >= 120 ? Math.round(s / 60) + ' minutes' : Math.round(s) + ' seconds'} long. Turn it off to get AI-picked clips instead. This run was not counted.`;

import { youtubeDuration } from '../../../lib/ytduration';
import { validateVideoUrl } from '../../../lib/validate';
import { parseLinks, youtubeIdOf } from '../../../lib/links';
import { kvEnabled, kvGetJson, kvSetJson } from '../../../lib/kv';
import { routeGuard } from '../../../lib/ratelimit';
import { waitUntil } from '@vercel/functions';
import { ytSourceMaxSec } from '../../../lib/downloader';
import { resolveYoutubeSecs } from '../../../lib/ytinfo';
import { downloadViaService, youtubeDownloader, youtubeInfoDuration, rapidEnabled, downloadApiEnabled, downloaderEnabled, downloadViaRapid, startRapidJob, pollRapidJob, youtubeJobFns, rapidDown, isFacebookUrl, resolveFacebookUrl, downloadFacebookViaApi, remoteSize, isDurationLimitError } from '../../../lib/downloader';
import { downloadToFile, probeRemoteDuration, probeDuration, localTranscript, segmentToBlob, clipAudio, localFfmpegAvailable, sweepStaleTmp, tmpBudget, audioFormMeta, isValidAudioBuffer, isGroqQuotaError } from '../../../lib/localprep';
import { subtitlesEnabled } from '../../../lib/subtitles';
import { startJobSubtitles, saveJobSubtitles } from '../../../lib/subtitle-handoff';
import { reserveAudioSec, releaseAudioSec } from '../../../lib/groqbudget';
import { jobsEnabled, jobsAvailable, newJobId, createJob, jobWriter, touchJob, beatJob, readJob, validJobId, readContinuation, continueSig, armContinuation, readJobMeta, claimStaleResume, kickResume, refundLostJob, claimKick, kickContinue, kickContinueFresh } from '../../../lib/jobs';
import { recordClipSources, pruneSlicesForClips } from '../../../lib/clipsrc';
import { shouldSlice, sliceFormat, planSlices, fetchSlices, buildSliceAudio, sliceFor, startHqJobs, fetchHqClip, SLICE_MAX_HOPS, HQ_FORMATS, rescueSlicesViaProxy } from '../../../lib/slices';
import { refundSlot } from '../../../lib/ratelimit';
import { getVercelOidcToken } from '@vercel/functions/oidc';
import { parseStreamUrl, resolveStream, windowPlaylist } from '../../../lib/stream';
import { resolveYoutubeLive, captureLiveWindow } from '../../../lib/ytlive';
import { proxyAllowed, downloadViaProxyFallback, redactProxy, isProxyBudgetError } from '../../../lib/ytproxy';
import { processWindowSec, sliceCapFor, uploadFallbackMessage, ytTooLongMessage, isUnsupportedSite } from '../../../lib/pipeline';
import { WHOLE_MAX_SEC, STREAM_MAX_SEC, LIVE_MINUTES } from '../../../lib/limits';

// Stream sources (Twitch/Kick) are transcribed in chunks so multi-hour VODs fit the
// 25 MB Whisper limit and the 300s function budget. Chunks run in parallel.
const STREAM_CHUNK_SEC = Number(process.env.STREAM_CHUNK_MINUTES || 60) * 60;
const fmtDur = (s) => { const h = Math.floor(s / 3600); const m = Math.round((s % 3600) / 60); return h ? `${h}h ${m}m` : `${m} min`; };

// Audio for [start, start+len] of an HLS/MP4 source -> Whisper, with timestamps shifted to source time.
async function streamChunkTranscript(audioUrl, start, len, timeoutMs, mp4 = false) {
  const rio = process.env.RENDERIO_API_KEY;
  if (!rio || !process.env.GROQ_API_KEY) return EMPTY_TRANSCRIPT;
  const t0 = Date.now();
  const win = mp4 ? { url: audioUrl, offset: start } : await windowPlaylist(audioUrl, start, len, rio);
  const url = await renderioRun({
    input_files: { in_video: win.url },
    ffmpeg_command: `${mp4 ? '' : HLS_FLAGS}-ss ${win.offset.toFixed(2)} -i {{in_video}} -t ${Math.ceil(len)} -map 0:a:0 -vn -ac 1 -ar 16000 -c:a libmp3lame -b:a 32k {{out_audio}}`,
    output_files: { out_audio: 'audio.mp3' },
  }, 'out_audio', rio, timeoutMs);
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('audio download ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > GROQ_MAX_BYTES) throw new Error('audio too large for Whisper');
  const tr = await transcribeWithFallback(buf, len);
  console.log('stream chunk transcript', { start, len, ms: Date.now() - t0, bytes: buf.length, words: tr.segments.length });
  const segments = tr.segments.map(x => ({ start: x.start + start, end: x.end + start, text: x.text }));
  return { text: tr.text, segments };
}

const exec = promisify(execFile);
const GROQ_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';

// Handles watch, youtu.be, shorts, embed and /live/<id> links.
function youtubeId(url) {
  return youtubeIdOf(url);
}

// Transcript shape used everywhere below: { text, segments: [{ start, end, text }] }
// Timestamps are what let the AI cut at the right second and let captions
// land on the spoken word instead of being spread evenly across the clip.
const EMPTY_TRANSCRIPT = { text: '', segments: [] };

async function fetchTranscript(url, attempts = 2) {
  for (let i = 0; i < attempts; i++) {
    const tr = await fetchTranscriptOnce(url);
    if (tr.segments.length || !youtubeId(url)) return tr;
    if (i < attempts - 1) await new Promise(r => setTimeout(r, 800));
  }
  return EMPTY_TRANSCRIPT;
}

async function fetchTranscriptOnce(url) {
  const id = youtubeId(url);
  if (!id) return EMPTY_TRANSCRIPT;
  try {
    const { YouTubeTranscriptApi } = await import('extract-youtube');
    const api = new YouTubeTranscriptApi();
    const tr = await api.fetch(id);
    const raw = typeof tr.toRawData === 'function' ? tr.toRawData() : tr;
    const snippets = raw?.snippets || raw?.transcript || raw || [];
    if (!Array.isArray(snippets)) return { text: String(raw || ''), segments: [] };
    const segments = snippets
      .map(s => {
        const text = String(s?.text ?? s ?? '').replace(/\s+/g, ' ').trim();
        const start = Number(s?.start ?? s?.offset ?? NaN);
        const dur = Number(s?.duration ?? s?.dur ?? 0);
        return text && Number.isFinite(start) ? { start, end: start + (dur > 0 ? dur : 2), text } : null;
      })
      .filter(Boolean);
    return { text: segments.map(s => s.text).join(' '), segments };
  } catch (e) {
    // Many videos simply have no captions; this is expected, not an error.
    console.warn('transcript unavailable:', String(e?.message || e).split('\n')[0].slice(0, 160));
    return EMPTY_TRANSCRIPT;
  }
}

function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// "[00:12] text" lines, trimmed to a token budget. Merges short caption
// fragments into ~4s lines so the model sees phrases, not word confetti.
function timestampedTranscript(transcript, maxChars = 24000) {
  const segs = transcript?.segments || [];
  if (!segs.length) return (transcript?.text || '').slice(0, maxChars);
  const lines = [];
  let cur = null;
  for (const s of segs) {
    if (cur && s.start - cur.start < 4) { cur.text += ' ' + s.text; cur.end = s.end; }
    else { if (cur) lines.push(cur); cur = { ...s }; }
  }
  if (cur) lines.push(cur);
  let out = '';
  for (const l of lines) {
    const line = `[${fmtTime(l.start)}] ${l.text}\n`;
    if (out.length + line.length > maxChars) break;
    out += line;
  }
  return out;
}

// Words spoken inside [start, start+len], with times relative to the clip start.
function wordsInWindow(transcript, start, len) {
  const segs = transcript?.segments || [];
  const end = start + len;
  const out = [];
  for (const s of segs) {
    if (s.end <= start || s.start >= end) continue;
    const words = s.text.split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const step = Math.max(0.12, (s.end - s.start) / words.length);
    words.forEach((w, i) => {
      const a = s.start + i * step;
      const b = a + step;
      if (a >= start && a < end) out.push({ w, a: a - start, b: Math.min(b, end) - start });
    });
  }
  return out;
}


const SAMPLE_VIDEOS = [
  'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4',
  'https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/360/Big_Buck_Bunny_360_10s_1MB.mp4',
  'https://test-videos.co.uk/vids/jellyfish/mp4/h264/360/Jellyfish_360_10s_1MB.mp4',
];

function cleanReasons(r) {
  if (!r || typeof r !== 'object') return null;
  const out = {};
  for (const k of ['hook', 'pacing', 'clarity', 'emotion']) if (r[k]) out[k] = String(r[k]).replace(/\s+/g, ' ').trim().slice(0, 90);
  return Object.keys(out).length ? out : null;
}

// Clip picking order: Groq (free tier) first, then Gemini, then the caller's heuristic picks.
async function scoreMoments(transcript, videoUrl, format, style, length, count = 1, groqOpts = {}) {
  try {
    const g = await scoreWithGroq(transcript, { videoUrl, format, style, length, count, ...groqOpts });
    if (g?.clips?.length) {
      for (const u of g.usage || []) meterGroq('score', u);
      return { clips: g.clips };
    }
  } catch (e) {
    console.warn('groq scoring error', e?.message);
  }
  return scoreWithGemini(transcript, videoUrl, format, style, length, count);
}

async function scoreWithGemini(transcript, videoUrl, format, style, length, count = 1) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const timed = !!transcript?.segments?.length;
  const prompt = buildScorePrompt({
    transcriptText: timed ? timestampedTranscript(transcript) : String(transcript?.text || transcript || '').slice(0, 14000),
    timed, count, length, videoUrl, format, style,
  });
  try {
    const g = await geminiGenerate({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.5, maxOutputTokens: 8192, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'low' } },
    }, { label: 'gemini score', timeoutMs: 55000, primaryMs: 25000 });
    if (!g.ok) { console.warn('gemini error', g.status || '', g.error); return null; }
    const data = g.data;
    meterGemini('score', data?.usageMetadata);
    const text = (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought && p.text).map(p => p.text).join('');
    const parsed = parseScoreJson(text);
    if (!Array.isArray(parsed?.clips)) { console.warn('gemini no clips', data?.candidates?.[0]?.finishReason, text.slice(0, 200)); return null; }
    parsed.clips = normalizeClips(parsed.clips);
    console.log('gemini scores', parsed.clips.map(c => [c.startSec, c.score]));
    return parsed.clips.length ? parsed : null;
  } catch (e) {
    console.warn('gemini error', e?.message);
    return null;
  }
}

async function transcribe(audioPath) {
  try { return await transcribeBuffer(await fs.readFile(audioPath)); } catch { return EMPTY_TRANSCRIPT; }
}

async function transcribeBuffer(buf) {
  const key = process.env.GROQ_API_KEY;
  if (!key || !buf?.length) return { ...EMPTY_TRANSCRIPT };
  if (!isValidAudioBuffer(buf)) return { ...EMPTY_TRANSCRIPT, status: 400, detail: 'invalid_media_file' };
  try {
    const meta = audioFormMeta(buf);
    const form = new FormData();
    form.append('file', new Blob([buf], { type: meta.type }), meta.name);
    form.append('model', 'whisper-large-v3-turbo');
    // Word-level timestamps: this is what makes captions land on the spoken word.
    form.append('response_format', 'verbose_json');
    form.append('timestamp_granularities[]', 'word');
    form.append('timestamp_granularities[]', 'segment');
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}` },
      body: form,
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200);
      console.warn('groq transcribe failed', res.status, detail);
      return { ...EMPTY_TRANSCRIPT, status: res.status, detail };
    }
    const data = await res.json();
    meterWhisper(data.duration);
    const words = Array.isArray(data.words) ? data.words : [];
    const segments = words.length
      ? words.map(w => ({ start: Number(w.start) || 0, end: Number(w.end) || (Number(w.start) || 0) + 0.3, text: String(w.word || '').trim() })).filter(w => w.text)
      : (Array.isArray(data.segments) ? data.segments.map(s => ({ start: Number(s.start) || 0, end: Number(s.end) || 0, text: String(s.text || '').trim() })).filter(s => s.text) : []);
    return { text: data.text || segments.map(s => s.text).join(' '), segments, src: words.length ? 'whisper' : 'whisper-seg' };
  } catch {
    return { ...EMPTY_TRANSCRIPT };
  }
}

async function transcribeWithFallback(buf, lenSec) {
  const tr = await transcribeBuffer(buf);
  if (tr.segments.length) return tr;
  if (isGroqQuotaError(tr) || !tr.segments.length) {
    const fb = await geminiTranscribe(buf, lenSec).catch(() => ({ ...EMPTY_TRANSCRIPT }));
    if (fb.segments.length) return fb;
  }
  return tr;
}


// Fallback transcription with Gemini (audio in, timestamped lines out) when Groq's quota is used up.
async function geminiTranscribe(buf, lenSec) {
  const key = process.env.GEMINI_API_KEY;
  if (!key || !buf?.length) return EMPTY_TRANSCRIPT;
  try {
    const prompt = 'Transcribe this audio verbatim. Return ONLY JSON {"lines":[{"t":seconds_from_start,"text":"..."}]} with one entry per sentence or short phrase (max ~12 words), t = when it starts, in seconds as a number.';
    const g = await geminiGenerate({
      contents: [{ parts: [{ inline_data: { mime_type: audioFormMeta(buf).type, data: Buffer.from(buf).toString('base64') } }, { text: prompt }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 32768, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'low' } },
    }, { label: 'gemini transcribe', timeoutMs: 90000, primaryMs: 45000, fallbackMs: 60000 });
    if (!g.ok) { console.warn('gemini transcribe failed', g.status || '', g.error); return EMPTY_TRANSCRIPT; }
    const data = g.data;
    meterGemini('transcribe', data?.usageMetadata);
    const text = (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought && p.text).map(p => p.text).join('');
    const lines = (JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || '{}').lines || [])
      .map(l => ({ t: Number(l.t), text: String(l.text || '').trim() })).filter(l => Number.isFinite(l.t) && l.text && l.t <= (lenSec || 1e9) + 5)
      .sort((a, b) => a.t - b.t);
    const segments = lines.map((l, k) => ({ start: l.t, end: lines[k + 1] ? lines[k + 1].t : Math.min(l.t + 4, lenSec || l.t + 4), text: l.text }));
    return { text: segments.map(x => x.text).join(' '), segments };
  } catch (e) { console.warn('gemini transcribe failed', e?.message); return EMPTY_TRANSCRIPT; }
}

const AUDIO_CAP_SEC = 90 * 60;
const GROQ_MAX_BYTES = 25 * 1024 * 1024;
async function audioTranscript(url, timeoutMs, direct = false) {
  const rio = process.env.RENDERIO_API_KEY;
  if (!rio || !process.env.GROQ_API_KEY) return EMPTY_TRANSCRIPT;
  if (!url || typeof url !== 'string') return EMPTY_TRANSCRIPT;
  const t0 = Date.now();
  const audioUrl = await renderioRun({
    [direct ? 'input_files' : 'input_urls']: { in_video: url },
    ffmpeg_command: `-i {{in_video}} -t ${AUDIO_CAP_SEC} -map 0:a:0 -vn -ac 1 -ar 16000 -c:a libmp3lame -b:a 32k {{out_audio}}`,
    output_files: { out_audio: 'audio.mp3' },
  }, 'out_audio', rio, timeoutMs);
  const r = await fetch(audioUrl, { cache: 'no-store' });
  if (!r.ok) throw new Error('audio download ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > GROQ_MAX_BYTES) throw new Error('audio too large for Whisper');
  const t1 = Date.now();
  const tr = await transcribeWithFallback(buf, AUDIO_CAP_SEC);
  console.log('audio transcript', { extractMs: t1 - t0, whisperMs: Date.now() - t1, bytes: buf.length, words: tr.segments.length });
  return tr;
}

// Server-side face tracking for vertical crops. One RenderIO job grabs 3 frames
// across the clip window as a single 3x1 contact sheet; Gemini vision returns the
// speaker's horizontal face center in each frame; we crop around the median.
// Width/height from a JPEG's SOF marker.
function jpegSize(buf) {
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xFF) { i++; continue; }
    const m = buf[i + 1];
    const len = buf.readUInt16BE(i + 2);
    if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

async function faceCropFor(url, start, len, timeoutMs = 45000, direct = false, hls = false) {
  const rio = process.env.RENDERIO_API_KEY;
  const gkey = process.env.GEMINI_API_KEY;
  if (!rio || !gkey) return null;
  if (!url || typeof url !== 'string') return null;
  try {
    const t0 = Date.now();
    const sheetUrl = await renderioRun({
      [direct ? 'input_files' : 'input_urls']: { in_video: url },
      ffmpeg_command: `${hls ? HLS_FLAGS : ''}-ss ${Number(start) || 0} -i {{in_video}} -t ${Number(len) || 30} -vf "fps=3/${Number(len) || 30},scale=480:-2,tile=3x1" -frames:v 1 -q:v 4 {{out_img}}`,
      output_files: { out_img: 'sheet.jpg' },
    }, 'out_img', rio, timeoutMs);
    const img = await fetch(sheetUrl, { cache: 'no-store' });
    if (!img.ok) return null;
    const jpg = Buffer.from(await img.arrayBuffer());
    const dims = jpegSize(jpg);
    const b64 = jpg.toString('base64');
    const prompt = 'This image is 3 video frames side by side (left, middle, right). For each frame, find the main speaker\'s face (the person talking or most prominent). Return ONLY JSON {"faces":[x1,x2,x3]} where each x is the horizontal center of that face as a fraction 0-1 of THAT frame\'s width, or null if no face.';
    const g = await geminiGenerate({
      contents: [{ parts: [{ inline_data: { mime_type: 'image/jpeg', data: b64 } }, { text: prompt }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 4096, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: 'low' } },
    }, { label: 'gemini face', timeoutMs: 22000, primaryMs: 8000, fallbackMs: 10000 });
    if (!g.ok) return null;
    const data = g.data;
    meterGemini('face', data?.usageMetadata);
    const text = (data?.candidates?.[0]?.content?.parts || []).filter(p => !p.thought && p.text).map(p => p.text).join('');
    const xs = (JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || '{}').faces || []).map(Number).filter(x => Number.isFinite(x) && x > 0.02 && x < 0.98) // 0/1 = model's "no face"
      .sort((a, b) => a - b);
    console.log('face track', { ms: Date.now() - t0, xs });
    if (!xs.length) return null;
    const cx = xs[Math.floor(xs.length / 2)];
    // Width of one frame once scaled to 1280 tall (from the contact sheet's real aspect).
    const aspect = dims ? (dims.w / 3) / dims.h : 16 / 9;
    if (aspect <= 9 / 16 + 0.01) return null; // already vertical: nothing to pan
    const W = 1280 * aspect;
    const f = Math.max(0, Math.min(1, (cx * W - 360) / (W - 720)));
    return `scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920:x=(iw-1080)*${f.toFixed(3)}:y=(ih-1920)/5`;
  } catch (e) {
    console.warn('face track failed', e?.message);
    return null;
  }
}

// Transcripts are cached per video for a week so repeat runs skip extraction.
const trKey = (url) => 'tr2:' + (youtubeId(url) || String(url).trim());
async function getCachedTranscript(url) {
  if (!kvEnabled) return null;
  const v = await kvGetJson(trKey(url));
  if (!v?.s?.length) return null;
  const segments = v.s.map(([start, end, text]) => ({ start, end, text }));
  return { text: segments.map(x => x.text).join(' '), segments, src: v.src || null };
}
async function setCachedTranscript(url, tr) {
  if (!kvEnabled || !tr?.segments?.length) return;
  const s = tr.segments.map(x => [Math.round(x.start * 100) / 100, Math.round(x.end * 100) / 100, x.text]);
  await kvSetJson(trKey(url), { s, src: tr.src || null }, 7 * 24 * 3600);
}

async function downloadSource(url, dir) {
  const key = process.env.TUNELIO_API_KEY;
  if (!key) return { path: null, error: 'TUNELIO_API_KEY missing' };
  try {
    const create = await fetch(
      'https://tunelio.dev/create?' + new URLSearchParams({ url, quality: '360p' }),
      { headers: { Authorization: 'Bearer ' + key } }
    );
    if (!create.ok) {
      const body = await create.text();
      return { path: null, error: 'tunelio ' + create.status + ' ' + body.slice(0, 180) };
    }
    const data = await create.json();
    const fileUrl = data.url || data.downloadUrl;
    if (!fileUrl) return { path: null, error: 'tunelio no url: ' + JSON.stringify(data).slice(0, 180) };
    const file = await fetch(fileUrl);
    if (!file.ok) return { path: null, error: 'file download ' + file.status };
    const buf = Buffer.from(await file.arrayBuffer());
    const out = path.join(dir, 'source.mp4');
    await fs.writeFile(out, buf);
    return { path: out, error: null };
  } catch (e) {
    return { path: null, error: e?.message || String(e) };
  }
}

async function cutClip(src, start, length, outPath) {
  const ffmpeg = ffmpegPath();
  if (!ffmpeg) return { ok: false, error: 'ffmpeg missing' };
  const attempts = [
    ['-y', '-ss', String(start), '-i', src, '-t', String(length), '-c', 'copy', '-movflags', '+faststart', outPath],
    ['-y', '-ss', String(start), '-i', src, '-t', String(length), '-c:v', 'libx264', '-c:a', 'aac', '-preset', 'ultrafast', '-movflags', '+faststart', outPath],
  ];
  let last = 'ffmpeg failed';
  for (const args of attempts) {
    try {
      await exec(ffmpeg, args);
      return { ok: true, error: null };
    } catch (e) {
      last = e?.message || String(e);
    }
  }
  return { ok: false, error: last.slice(0, 180) };
}

// Recent results cache, keyed by URL + options. Uses KV/Redis when configured so
// it survives across serverless instances; otherwise per-instance memory.
const CACHE_TTL_SEC = 60 * 30;
const recentCache = new Map();
function cacheKey(url, opts) { return 'gen:' + JSON.stringify([String(url || '').trim(), opts]); }
async function getCached(key) {
  if (kvEnabled) return kvGetJson(key);
  const hit = recentCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_SEC * 1000) { recentCache.delete(key); return null; }
  return hit.clips;
}
async function setCached(key, clips) {
  if (kvEnabled) { await kvSetJson(key, clips, CACHE_TTL_SEC); return; }
  recentCache.set(key, { at: Date.now(), clips });
  if (recentCache.size > 20) {
    const first = recentCache.keys().next().value;
    recentCache.delete(first);
  }
}

// Run async jobs with at most `limit` in flight; results keep their index.
async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

// Resume/poll a background job: returns events from index `from` onward.
export async function GET(request) {
  const u = new URL(request.url);
  // Preview-only diagnostic: confirms the bundled ffmpeg binary resolves and runs.
  if (u.searchParams.get('diag') === 'ffmpeg' && process.env.VERCEL_ENV !== 'production' && process.env.TEST_BYPASS_SECRET
    && request.headers.get('x-test-bypass') === process.env.TEST_BYPASS_SECRET) {
    const bin = ffmpegPath();
    const v = bin ? await exec(bin, ['-version']).then(r => r.stdout.split('\n')[0]).catch(e => 'ERR ' + e.message) : null;
    return NextResponse.json({ bin, version: v, downloader: !!youtubeDownloader(), via: youtubeDownloader()?.name || null, rapid: rapidEnabled, api: downloadApiEnabled, rapidDown: rapidEnabled ? await rapidDown() : null });
  }
  const id = u.searchParams.get('job');
  const from = Math.max(0, parseInt(u.searchParams.get('from') || '0', 10) || 0);
  if (!validJobId(id)) return NextResponse.json({ found: false }, { status: 400 });
  const j = await readJob(id, from).catch(() => ({ found: false }));
  // A hand-off the server couldn't start itself (508 loop protection): start it from this
  // browser-originated request, which begins a fresh request chain.
  if (j.found && !j.done && j.kick && !j.lost && j.hasPayload) {
    const meta = await readJobMeta(id).catch(() => null);
    if (meta?.payload && await claimKick(id)) {
      const ok = await kickContinue(id, new URL(request.url).origin, meta.payload);
      console.log('job kick', { ok, hops: meta.hops || 0 });
      if (ok) return NextResponse.json({ ...j, kick: false, resuming: true }, { headers: { 'Cache-Control': 'no-store' } });
    }
  }
  if (j.found && !j.done && j.stale && !j.lost && j.hasPayload) {
    const meta = await readJobMeta(id).catch(() => null);
    const origin = new URL(request.url).origin;
    let ok = false;
    if (meta?.payload) {
      try {
        const headers = {};
        try { const tok = await getVercelOidcToken(); if (tok) headers['x-vercel-trusted-oidc-idp-token'] = tok; } catch {}
        // kickResume signs the job id; extra headers are forwarded via a wrapper fetch inside if we pass origin only.
        ok = await kickResume(id, origin, meta.payload);
      } catch { ok = false; }
    }
    if (ok) {
      return NextResponse.json({ ...j, stale: false, lost: false, resuming: true }, { headers: { 'Cache-Control': 'no-store' } });
    }
    await refundLostJob(id, meta || {}).catch(() => {});
    return NextResponse.json({ ...j, lost: true }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json(j, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request) {
  const reqStart = Date.now(); // the 300s function clock starts here, not when the stream opens
  const limited = await routeGuard(request, 'generate', 60, 3600);
  if (limited) return limited;
  if (await flagOn('pause_generation')) return Response.json({ error: 'Clip generation is paused for a few minutes for maintenance. Please try again soon.' }, { status: 503 });
  const body = await request.json().catch(() => ({}));
  const { videoUrl: rawUrl, clipFormat = 'shorts_9_16', aiStyle: rawStyle, autoSubtitles, aiHook, clipCount = 1, faceCrop } = body;
  const pack = ['bold', 'podcast', 'gameplay'].includes(body.pack) ? body.pack : null;
  // The browser may suggest a crop filter; only accept the exact shape cropFromFace() builds.
  const brand = sanitizeBrand(body.brand);
  const safeClientCrop = typeof faceCrop === 'string' && /^scale=(720:1280|1080:1920):force_original_aspect_ratio=increase,crop=(720:1280|1080:1920):x=\(iw-(720|1080)\)\*[01]\.\d{3}:y=\(ih-(1280|1920)\)\*[01]\.\d{3}$/.test(faceCrop) ? faceCrop : null;
  let clipLength = Math.min(900, Math.max(5, Math.round(Number(body.clipLength)) || 30));
  // "Use whole video": the entire source (2 minutes or less) becomes one clip. Counts as one clip.
  const whole = body.wholeVideo === true;
  if (whole) clipLength = WHOLE_MAX_SEC;
  const aiStyle = ['clean_viral','character_swap','anime_action','kids_3d'].includes(rawStyle) ? rawStyle : 'clean_viral';
  const count = whole ? 1 : Math.min(8, Math.max(1, Math.round(Number(clipCount)) || 1));
  if (!rawUrl) return NextResponse.json({ success: false, message: 'Missing videoUrl' }, { status: 400 });
  // One video per request. If several links arrive glued together (no separator),
  // take only the first; the browser sends each link as its own request.
  const parsed = parseLinks(rawUrl, 1);
  if (parsed.found > 1) console.warn('generate: multiple links in one request; using first', { found: parsed.found });
  const videoUrl = validateVideoUrl(parsed.links[0] || rawUrl);
  if (!videoUrl) {
    return NextResponse.json({ success: false, message: 'That doesn\'t look like a public video link. Paste a YouTube (or other public video) URL.', code: 'bad_link' }, { status: 400 });
  }
  const ytId = youtubeId(videoUrl);
  // Private uploads are handed to RenderIO as a short-lived presigned Blob URL (read straight
  // from Blob, not streamed through /api/media).
  const rioUrl = await toRenderUrl(videoUrl);
  let ytSecs = 0;
  let ytLivePending = false;
  let ytWindowed = null;
  if (ytId) {
    // Continuations reuse the length the first invocation found (KV-cached) instead of re-probing.
    const secs = await resolveYoutubeSecs(ytId, videoUrl);
    ytSecs = secs || 0;
    console.log('yt duration', { ytId, secs });
    if (secs === -1) {
      ytLivePending = true;
    } else if (secs === -2) {
      return NextResponse.json({ success: false, message: 'That YouTube stream hasn’t started yet. Try again after it goes live and ends.', code: 'not_started' }, { status: 400 });
    } else if (secs === 0) {
      return NextResponse.json({ success: false, message: 'That YouTube video is unavailable (private, removed, or region-locked). Try another link.', code: 'unavailable_video' }, { status: 400 });
    } else if (secs > ytSourceMaxSec() + 1) {
      // The downloader refuses these for length (even trimmed slices); say so before charging.
      return NextResponse.json({ success: false, message: ytTooLongMessage(secs, ytSourceMaxSec()), code: 'too_long', tooLong: true, upload: true, secs: Math.round(secs) }, { status: 400 });
    }
  }

  // Twitch / Kick, and YouTube live: resolve to media playlists and decide which window to transcribe.
  const streamInfo = parseStreamUrl(videoUrl);
  let media = null;
  if (streamInfo) {
    try { media = await resolveStream(streamInfo); } catch (e) {
      if (e?.userFacing) return NextResponse.json({ success: false, message: e.message, code: e.code }, { status: 400 });
      await reportError('generate:stream', e, videoUrl);
      return NextResponse.json({ success: false, message: 'We could not read that stream right now. Try again in a minute.' }, { status: 502 });
    }
  }
  if (ytLivePending && !media) {
    try { media = await resolveYoutubeLive(ytId, { proxySalt: 'live:' + ytId }); } catch (e) {
      if (e?.userFacing) return NextResponse.json({ success: false, message: e.message, code: e.code, upload: true }, { status: 400 });
      await reportError('generate:ytlive', e, videoUrl);
      return NextResponse.json({ success: false, message: 'We could not attach to this live YouTube stream right now. Try again in a minute, wait until it ends and paste the replay, or upload a recording.', upload: true }, { status: 502 });
    }
  }
  if (media) {
    const dur = Math.floor(Number(media.duration) || 0);
    if (media.live) {
      const mins = LIVE_MINUTES.includes(Number(body.liveMinutes)) ? Number(body.liveMinutes) : 10;
      // Stay ~20s back from the live edge: the newest segment is often still being written.
      const end = Math.max(0, dur - 20);
      media.winLen = Math.min(mins * 60, end);
      media.winStart = Math.max(0, end - media.winLen);
      media.liveMinutes = mins;
      if (media.winLen < Math.max(30, clipLength + 2)) {
        return NextResponse.json({ success: false, message: 'This stream only just started, so there isn’t enough footage yet. Try again in a few minutes, or upload a recording.', code: 'not_started' }, { status: 400 });
      }
    } else {
      media.winStart = 0;
      media.winLen = dur || 0;
    }
    if (!media.winLen) return NextResponse.json({ success: false, message: 'We could not read the length of that video. Try another link.' }, { status: 400 });
  }

  // Whole-video mode: confirm the length before charging. Unknown length is capped at WHOLE_MAX_SEC.
  // Too-long answers carry code 'whole_too_long' so the browser can rerun as highlight clips.
  let wholeSec = 0;
  if (whole) {
    if (media) wholeSec = media.live ? 0 : media.winLen;
    else if (ytId) wholeSec = ytSecs > 0 ? ytSecs : 0;
    else if (localFfmpegAvailable()) wholeSec = await probeRemoteDuration(rioUrl, null, null, 12000).catch(() => 0);
    if (media?.live) return NextResponse.json({ success: false, message: '"Use whole video" needs a finished video, not a live stream. Turn it off to clip the last few minutes.', code: 'live' }, { status: 400 });
    if (wholeSec > WHOLE_MAX_SEC + 0.5) return NextResponse.json({ success: false, message: WHOLE_TOO_LONG(wholeSec), tooLong: true, whole: true, code: 'whole_too_long', secs: Math.round(wholeSec) }, { status: 400 });
    if (wholeSec > 0) clipLength = Math.max(1, Math.ceil(wholeSec));
    console.log('whole video', { wholeSec, clipLength });
  }

  // Capacity pre-check (before charging usage): a run needs ~1 cut per clip plus audio and face jobs.
  // If local ffmpeg is available we still accept the run and fall back instead of refusing.
  const audioChunks = media ? Math.max(1, Math.ceil(media.winLen / STREAM_CHUNK_SEC)) : 1;
  if (process.env.RENDERIO_API_KEY && (await renderioLeft()) < count + 2 + audioChunks && !localFfmpegAvailable()) {
    return NextResponse.json({ success: false, message: CAPACITY_MESSAGE, capacity: true }, { status: 503 });
  }

  // Identity comes only from the signed session cookie, never from the request body.
  const ip = clientIp(request);
  // Signed follow-up of an existing job (see hand-off below): same job, already charged.
  let cont = null;
  if (request.headers.get('x-resume-job')) {
    cont = await claimStaleResume(request).catch(() => null);
    if (!cont) return new NextResponse(null, { status: 204 });
  } else {
    cont = await readContinuation(request).catch(() => null);
    if (request.headers.get('x-continue-job') && !cont) return new NextResponse(null, { status: 204 });
  }
  const email = cont ? (cont.email || null) : paidEmail(request);
  const ent = email ? await getEntitlement(email).catch(() => null) : null;
  const pro = !!ent?.pro;
  let creditSpent = false;
  // The homepage sample video is a free demo: it never spends a free slot or a credit.
  const isExample = ytId === EXAMPLE_YT_ID;
  if (!cont && !pro && !isExample && ent?.credits > 0 && (await freeUsed(ip)) >= FREE_DAILY_LIMIT) {
    // Free allowance is used up: spend one server-side credit up front (atomic).
    creditSpent = await consumeCredit(email).catch(() => false);
  }
  if (cont) creditSpent = !!cont.creditSpent;
  const tier = cont?.tier || (pro ? 'pro' : creditSpent ? 'credits' : isExample ? 'example' : 'free');
  if (media && !media.live && !media.mp4) {
    const max = tier === 'free' || tier === 'example' ? STREAM_MAX_SEC.free : STREAM_MAX_SEC.paid;
    if (media.winLen > max) {
      if (creditSpent) await refundCredit(email).catch(() => {});
      const paidMax = fmtDur(STREAM_MAX_SEC.paid);
      return NextResponse.json({
        success: false,
        message: tier === 'free'
          ? `That VOD is ${fmtDur(media.winLen)} long. Free runs handle streams up to ${fmtDur(max)}; Pro and credit runs handle up to ${paidMax}. Upgrade, or paste a Twitch clip or a shorter VOD.`
          : `That VOD is ${fmtDur(media.winLen)} long. The current limit is ${paidMax} per run. Paste a shorter VOD or a Twitch clip.`,
        tooLong: true,
        code: 'too_long',
      }, { status: 400 });
    }
  }
  const processMax = processWindowSec(tier);
  const canSliceYt = !!(ytId && !media && rapidEnabled && jobsEnabled && localFfmpegAvailable()
    && !process.env.YT_DOWNLOAD_FORMAT && process.env.SLICE_DISABLE !== '1');
  if (ytId && !media && ytSecs > processMax) {
    if (canSliceYt) {
      ytWindowed = { sourceSec: ytSecs, processMax };
      ytSecs = processMax;
      console.log('yt windowed', ytWindowed);
    } else if (!cont) {
      if (creditSpent) await refundCredit(email).catch(() => {});
      return NextResponse.json({
        success: false,
        message: `That YouTube video is ${fmtDur(ytSecs)} long. Upload the MP4 (or a trimmed part) to clip it. This run was not counted.`,
        tooLong: true,
        code: 'too_long',
        upload: true,
      }, { status: 400 });
    }
  }
  const watermark = tier === 'free' || tier === 'example'; // Pro and credit-paid runs are never watermarked.
  // Test-only bypass (set TEST_BYPASS_SECRET on Preview only): skips daily usage counters.
  const bypass = !!process.env.TEST_BYPASS_SECRET && process.env.VERCEL_ENV !== 'production'
    && request.headers.get('x-test-bypass') === process.env.TEST_BYPASS_SECRET;
  const noCache = bypass && !!body.noCache;
  const limit = cont ? { ok: true, refund: () => refundSlot(cont.slotKey), key: cont.slotKey }
    : bypass ? { ok: true, refund: async () => {}, key: null } : await checkLimit(ip, tier);
  if (!limit.ok) {
    if (creditSpent) await refundCredit(email).catch(() => {});
    return NextResponse.json({ success: false, message: limit.message, limitReached: !!limit.limitReached, code: limit.limitReached ? 'daily_limit' : limit.status === 429 ? 'rate_limited' : undefined }, { status: limit.status });
  }
  // Give the usage slot (and credit) back when the run produces no real clips.
  let refunded = false;
  // The run is a server-side job: it keeps going if the browser backgrounds or drops
  // the stream, and the client can resume it via GET /api/generate?job=<id>.
  const jobId = cont ? cont.jobId : (jobsEnabled && jobsAvailable()) ? newJobId() : null;
  if (jobId && !cont) await createJob(jobId, { slotKey: limit.key, creditSpent, email: creditSpent ? email : null, tier, payload: body }).catch(() => {});
  const refundUsage = async () => {
    if (refunded) return;
    refunded = true;
    if (jobId) await touchJob(jobId, { refunded: true });
    await limit.refund?.();
    if (creditSpent) await refundCredit(email).catch(() => {});
  };

  try {
  const vertical = clipFormat === 'shorts_9_16';
  // Shared state filled in by the setup steps inside the stream.
  const ctx = { dir: null, source: null, transcript: EMPTY_TRANSCRIPT, downloadError: null, resumeHq: cont?.hq || null };
  // When the AI can't score (no transcript, or the model call failed) we still
  // cut evenly spaced clips, but we say so instead of inventing viral scores.
  const unscoredClips = (n) => {
    const segs = ctx.transcript?.segments || [];
    if (media) {
      // Spread evenly across the stream window (absolute source time).
      const usable = Math.max(0, media.winLen - Number(clipLength) - 2);
      const n2 = Math.max(1, Math.min(n, Math.floor(media.winLen / Number(clipLength)) || 1));
      return Array.from({ length: n2 }, (_, i) => {
        const st = Math.floor(media.winStart + (n2 === 1 ? Math.min(5, usable) : (usable * i) / (n2 - 1)));
        return { title: `Clip ${i + 1}`, hook: '', hooks: [], caption: '', hashtags: '', bestTime: '', ...heuristicScore(st), scored: true, estimated: true, startSec: st };
      });
    }
    const lastSec = segs.length ? segs[segs.length - 1].end : 0;
    const span = Math.max(Number(clipLength) * n + 10, lastSec - Number(clipLength));
    const gap = Math.max(Number(clipLength) + 2, Math.floor(span / n));
    return Array.from({ length: n }, (_, i) => ({
      title: `Clip ${i + 1}`,
      hook: '',
      hooks: [],
      caption: '',
      hashtags: '',
      bestTime: '',
      ...heuristicScore(5 + i * gap),
      scored: true,
      estimated: true,
      startSec: 5 + i * gap,
    }));
  };
  // Fallback score from signals we have: speech density (energy), whether the
  // window opens on a hook-like line, and how close it is to the start.
  function heuristicScore(start) {
    const len = Number(clipLength) || 30;
    const segs = ctx.transcript?.segments || [];
    const inWin = segs.filter(s => s.start >= start && s.start < start + len);
    const words = inWin.reduce((n, s) => n + String(s.text).split(/\s+/).filter(Boolean).length, 0);
    const wps = words / len;
    const text = inWin.map(s => s.text).join(' ');
    const first = inWin.slice(0, 6).map(s => s.text).join(' ');
    let score = 58;
    if (segs.length) {
      score += Math.min(12, Math.round(wps * 4));
      if (/[?!]|\b(never|nobody|secret|why|how|stop|biggest|worst|best|\d+)\b/i.test(first)) score += 6;
      if (/!/.test(text)) score += 3;
      if (wps < 0.5) score -= 6;
    } else {
      score += 4; // music/action footage with no speech
    }
    score += Math.max(0, 4 - Math.floor((start - (media?.winStart || 0)) / 120));
    score = Math.max(35, Math.min(82, score));
    const reason = segs.length
      ? `Estimated score (AI scoring unavailable): ${wps.toFixed(1)} words/sec of speech${score >= 70 ? ' with a strong opening' : ''}.`
      : 'Estimated score: no speech detected, so this is based on clip position and length rather than dialogue.';
    return { score, reason, reasons: { hook: segs.length ? 'Estimated from opening line' : 'Visual-only opening', pacing: `${wps.toFixed(1)} words/sec`, emotion: 'Estimate, not AI-rated' } };
  }

  // Where clip i's picture comes from: the single local source, or (sliced long videos) its
  // HQ cut when that arrived in time, else the light-resolution slice that contains it.
  async function clipSource(start, len, i) {
    if (!ctx.sliced) return { file: ctx.local, rel: start };
    const hq = ctx.hq?.[i];
    if (hq?.file) { ctx.hqUsed = (ctx.hqUsed || 0) + 1; return hq; }
    const slices = ctx.sliced.plan.slices;
    const files = ctx.sliced.files;
    const sl = sliceFor(slices, start, len);
    if (files.get(sl.k)) return { file: files.get(sl.k), rel: sl.rel };
    // The slice that fits this clip best never downloaded (partial set on the last hop).
    // Use another downloaded slice that fully covers the clip; otherwise fail just this clip
    // with a clear message instead of handing ffmpeg an undefined input
    // ("Error opening input file undefined").
    const alt = slices
      .filter(x => files.get(x.k) && x.start <= start + 0.01 && start + len <= x.end + 0.01)
      .sort((a, b) => (b.end - b.start) - (a.end - a.start))[0];
    if (alt) return { file: files.get(alt.k), rel: Math.max(0, start - alt.start) };
    throw new Error('this moment is in a part of the video that did not finish downloading');
  }

  async function runOne(c, i) {
    const start = Number(c.startSec || 0);
    let len = Number(clipLength);
    if (whole && ctx.sourceSec > 0) len = Math.min(len, Math.max(1, Math.ceil(ctx.sourceSec)));
    let playUrl = SAMPLE_VIDEOS[i % SAMPLE_VIDEOS.length];
    let real = false;

    const rio = process.env.RENDERIO_API_KEY;
    let seg = null;
    if (rio) {
      try {
        const label = autoSubtitles !== false && c.scored !== false ? (c.hook || c.title || '') : '';
        let timedWords = autoSubtitles !== false ? (c._presetWords || wordsInWindow(ctx.transcript, start, len)) : [];
        // Track the speaker for vertical clips while there's time left in the 300s budget.
        let crop = null;
        // Skip face tracking when the monthly RenderIO budget is getting tight.
        let src = ctx.srcP ? await ctx.srcP : { url: rioUrl, direct: false };
        // HLS stream sources: a per-clip playlist with just the needed segments.
        const hls = !!(media && !media.mp4);
        let win;
        if (ctx.local) {
          // Small pre-trimmed segment (starts at the clip start) instead of the full source.
          // Lossless stream-copy segment; `offset` is where the clip really starts inside it
          // (the cut snaps back to a keyframe), so RenderIO seeks there frame-accurately.
          const lf = await clipSource(start, len, i);
          seg = await segmentToBlob(lf.file, ctx.dir, lf.rel, len, `${i}`);
          win = { url: seg.url, offset: seg.offset };
          // Sliced YouTube videos have no whole-source copy in Blob: remember this clip's segment
          // (it starts seg.offset before the clip) so the Studio re-render can use it.
          if (ytId && ctx.sliced && seg.blobUrl) (ctx.clipSrcs ||= []).push({ blob: seg.blobUrl, from: start - seg.offset, to: start + len, fmt: lf.fmt || ctx.sliced.fmt || '' });
          src = { ...src, direct: true };
          // YouTube captions only carry phrase (or approximate) timings. Re-time this clip's
          // words with Whisper on the clip's own exact-start audio so captions land on the word.
          if (timedWords.length && ctx.transcript?.src !== 'whisper' && process.env.GROQ_API_KEY && len <= 900 && (ctx.retimeSec || 0) + len <= Number(process.env.RETIME_RUN_MAX_SEC || 1800)
            && Date.now() - (ctx.startedAt || Date.now()) < 200000 && await reserveAudioSec(len).catch(() => false)) {
            ctx.retimeSec = (ctx.retimeSec || 0) + len;
            try {
              const tr = await transcribeBuffer(await clipAudio(lf.file, ctx.dir, lf.rel, len, `${i}`));
              const ww = (tr.segments || []).filter(w => w.start < len).map(w => ({ w: w.text, a: Math.max(0, w.start), b: Math.min(len, Math.max(w.end, w.start + 0.05)) }));
              if (ww.length >= Math.max(3, timedWords.length * 0.5)) { timedWords = ww; c._retimed = true; }
              else await releaseAudioSec(len).catch(() => {});
            } catch (e) { console.warn('clip retime failed', e?.message); await releaseAudioSec(len).catch(() => {}); }
          }
        } else {
          win = hls ? await windowPlaylist(media.videoUrl, start, len, rio) : { url: src.url, offset: start };
        }
        if (whole && !wholeSec && !ctx.sourceSec && src.url && !hls && localFfmpegAvailable()) {
          // Length still unknown (e.g. a resolved Facebook/direct URL): probe it now; otherwise stay capped at WHOLE_MAX_SEC.
          const sec = await probeRemoteDuration(src.url, null, null, 10000).catch(() => 0);
          if (sec > WHOLE_MAX_SEC + 0.5) { const e = new Error(WHOLE_TOO_LONG(sec)); e.code = 'whole_too_long'; throw e; }
          if (sec > 0) { ctx.sourceSec = sec; len = Math.min(len, Math.max(1, Math.ceil(sec))); }
        }
        const long = len > 90;
        const cutOpts = { format: clipFormat, wordCaptions: true, timedWords, style: pack || aiStyle, pack, crop: crop || safeClientCrop, brand, direct: src.direct, watermark, hls, long, ...(long ? { timeoutMs: Math.max(60000, 262000 - (Date.now() - (ctx.startedAt || Date.now()))) } : {}) };
        const rioOk = await shouldUseRenderio();
        if (!long && rioOk && vertical && Date.now() - (ctx.startedAt || Date.now()) < 170000 && (await renderioLeft()) > count + 10) {
          crop = await faceCropFor(win.url, win.offset, len, src.direct ? 30000 : 45000, src.direct, hls);
          cutOpts.crop = crop || safeClientCrop;
        }
        let rendered = null;
        if (rioOk) {
          try {
            rendered = await renderioCut(win.url, win.offset, len, rio, label, vertical, cutOpts);
          } catch (e) {
            if (isRenderioUnavailable(e)) await markRenderioDown(e.message);
            else if (!seg?.file && !ctx.local && !win?.url) throw e;
            else console.warn('renderio failed; trying local ffmpeg', String(e.message).slice(0, 160));
          }
        }
        if (!rendered) {
          let srcFile = seg?.file || null;
          if (!srcFile && ctx.local) srcFile = (await clipSource(start, len, i)).file;
          if (!srcFile && win?.url && localFfmpegAvailable()) {
            srcFile = path.join(ctx.dir, `rsrc_${i}.mp4`);
            await downloadToFile(win.url, srcFile, 90000);
          }
          if (!srcFile || !localFfmpegAvailable()) throw new Error(ctx.downloadError || 'renderio unavailable and no local source');
          const out = path.join(ctx.dir, `clip_${i}.mp4`);
          await localCutToFile({ src: srcFile, out, start: win.offset || 0, length: len, caption: label, vertical, opts: { ...cutOpts, hls: false } });
          if (!process.env.BLOB_READ_WRITE_TOKEN) throw new Error('clip storage is not configured');
          const blob = await put(`clips/${Date.now()}_${i}.mp4`, await fs.readFile(out), { access: 'private', contentType: 'video/mp4', addRandomSuffix: true });
          rendered = toFetchable(blob.url, 365 * 24 * 3600);
          await fs.rm(out, { force: true }).catch(() => {});
        }
        if (!rendered) throw new Error(ctx.downloadError || 'clip encode failed');
        playUrl = rendered;
        c._crop = crop || safeClientCrop || null;
        c._words = timedWords;
        real = true;
      } catch (e) {
        ctx.downloadError = e?.message || String(e);
        if (e?.capacity) ctx.capacity = true;
      } finally {
        if (seg?.file) await fs.rm(seg.file, { force: true }).catch(() => {});
      }
    } else if (ctx.source) {
      const out = path.join(ctx.dir, `clip_${i}.mp4`);
      const cut = await cutClip(ctx.source, start, len, out);
      let ok = cut.ok;
      let fileToUpload = out;
      if (!cut.ok) {
        ctx.downloadError = cut.error;
        fileToUpload = ctx.source;
        ok = true;
      }
      if (ok && process.env.BLOB_READ_WRITE_TOKEN) {
        try {
          const buf = await fs.readFile(fileToUpload);
          const blob = await put(`clips/${Date.now()}_${i}.mp4`, buf, {
            access: 'private',
            contentType: 'video/mp4',
            addRandomSuffix: true,
          });
          playUrl = toFetchable(blob.url, 365 * 24 * 3600);
          real = true;
        } catch (e) {
          console.error('blob upload failed', e?.message);
        }
      }
    }

    return {
      id: `c_${Date.now()}_${i + 1}`,
      title: c.title,
      hook: aiHook ? (c.hook || '') : '',
      hooks: Array.isArray(c.hooks) ? c.hooks.slice(0, 3) : [c.hook].filter(Boolean),
      score: c.scored === false ? 0 : (c.score || 70),
      viralScore: c.scored === false ? 0 : (c.score || 70),
      scored: c.scored !== false,
      duration: `${ctx.sourceSec && ctx.sourceSec < len ? Math.max(1, Math.floor(ctx.sourceSec)) : len}s`,
      format: clipFormat,
      style: pack || aiStyle,
      caption: autoSubtitles ? (c.caption || '') : '',
      socialCaption: c.caption || '',
      hashtags: c.hashtags || '',
      bestTime: c.bestTime || '',
      aiPrompt: c.reason || c.hook || '',
      reason: c.reason || c.hook || '',
      reasons: c.reasons || null,
      pack: pack || null,
      videoUrl: playUrl,
      source: videoUrl,
      startSec: start,
      endSec: start + len,
      // Kept so the caption editor can re-render this clip with the same timing/crop.
      words: (c._words || []).slice(0, 1500).map(w => ({ w: w.w, a: Math.round(w.a * 100) / 100, b: Math.round(w.b * 100) / 100 })),
      crop: c._crop || null,
      whole: whole || undefined,
      preview: !real,
    };
  }
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      const meter = newMeter();
      const t0 = Date.now();
      const writer = jobId ? jobWriter(jobId) : null;
      let open = true;
      const enqueue = (obj) => {
        if (!open) return;
        try { controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n')); } catch { open = false; }
      };
      const close = () => { if (!open) return; open = false; try { controller.close(); } catch {} };
      enqueue({ type: 'job', id: jobId });
      let finished = false;
      let clipsSent = 0;
      const send = (obj) => {
        if (finished) return;
        if (obj.type === 'done') finished = true;
        if (obj.type === 'clip') clipsSent += 1;
        writer?.push(obj);
        enqueue(obj);
      };
      let watchdog = null;
      let handedOff = false;
      let runEnded = false; // the watchdog already ended this run (refunded, told the user)
      // Resolved when the watchdog ends the run, so waitUntil stops waiting on stuck RenderIO
      // calls and the invocation ends before Vercel's hard 300s kill.
      let stopRun = () => {};
      const stopP = new Promise(r => { stopRun = r; });
      // Continue this same job in a fresh invocation (fresh 300s budget). See local prep.
      // hop = how many hand-offs led to this invocation (0 for the user's own request).
      const hop = cont ? (cont.hops || 1) : 0;
      const canHop = !!jobId && hop < SLICE_MAX_HOPS;
      const handOff = async () => {
        console.log('handing off', { hop: hop + 1, ms: Date.now() - t0 });
        handedOff = true;
        if (watchdog) clearTimeout(watchdog);
        if (hb) clearInterval(hb);
        if (writer) await writer.flush();
        await saveJobSubtitles(ctx, jobId, Math.min(5000, Math.max(0, reqStart + 285000 - Date.now())));
        await armContinuation(jobId, hop + 1);
        try { if (ctx.dir) await fs.rm(ctx.dir, { recursive: true, force: true }); } catch {}
        const headers = { 'Content-Type': 'application/json', 'x-continue-job': jobId, 'x-continue-sig': continueSig(jobId) };
        try { const t = await getVercelOidcToken(); if (t) headers['x-vercel-trusted-oidc-idp-token'] = t; } catch {}
        let ok = false;
        try {
          const res = await fetch(`${new URL(request.url).origin}/api/generate`, { method: 'POST', headers, body: JSON.stringify(body), cache: 'no-store' });
          ok = res.ok;
          console.log('handoff', { status: res.status, ms: Date.now() - t0 });
          res.body?.cancel().catch(() => {});
        } catch (e) { console.warn('handoff failed', e?.message); }
        if (!ok) {
          // Vercel's loop protection answers 508 once a function has called itself a few times in
          // a row (the hand-off to hop 5). Start the armed continuation on a bare socket, which
          // is not tagged as part of this request chain, so the job keeps going even if the
          // browser has left. If that also fails, keep the job armed: the browser's next poll
          // starts the next hop (see GET ?job=). A dead job is resumed or refunded by the
          // stale-job path as before.
          const fresh = await kickContinueFresh(jobId, new URL(request.url).origin, body).catch(() => false);
          if (!fresh) await touchJob(jobId, { kick: Date.now() }).catch(() => {});
          send({ type: 'status', label: 'Still working — continuing on a fresh server…' });
          if (writer) await writer.flush();
        }
        close();
      };
      const hb = jobId ? setInterval(() => { beatJob(jobId); }, 20000) : null; // 1 Redis command per beat; stale after 90s
      const work = withMeter(meter, async () => {
      const ytJobs = youtubeJobFns(videoUrl);
      // Watchdog: if the run would outlive the function, end it cleanly (refund + clear message)
      // instead of being killed and showing up as a lost run.
      watchdog = setTimeout(async () => {
        if (finished) return;
        // Out of time in this invocation but the job may continue on a fresh one (slices are
        // saved in Blob and the transcript is cached once done). Hand off instead of failing
        // a run that is still making progress, as long as hops remain.
        if (clipsSent === 0 && canHop && !handedOff && jobId) {
          try {
            console.warn('time budget reached; continuing on a fresh server', { hop });
            await handOff();
            runEnded = true;
            stopRun();
            return;
          } catch (e) { console.warn('time-budget handoff failed', e?.message); }
        }
        runEnded = true;
        if (clipsSent > 0) {
          send({ type: 'done', note: 'Some clips ran out of time.', total: clipsSent, real: clipsSent, preview: 0, failed: count - clipsSent });
          if (writer) { await writer.flush(); await touchJob(jobId, { done: true }); }
          close();
          stopRun();
          return;
        }
        await refundUsage().catch(() => {});
        reportError('generate:timeout', 'run exceeded time budget', videoUrl).catch(() => {});
        const msg = 'This video took too long to process. Try a shorter video, fewer clips, or upload the file. This run was not counted.';
        send({ type: 'error', message: msg });
        send({ type: 'done', total: 0, real: 0, preview: 0, failed: count, refunded: true, reason: 'too long' });
        if (writer) { await writer.flush(); await touchJob(jobId, { done: true }); }
        close();
        stopRun();
      }, Math.max(10000, RUN_BUDGET_MS - (Date.now() - reqStart)));
      try {
      const key = cacheKey(videoUrl, [clipFormat, aiStyle, whole ? 'whole2' : Number(clipLength), autoSubtitles !== false, !!aiHook, brand, pack, 'v3', watermark ? 'wm' : 'clean', media?.live ? 'live' + media.liveMinutes : '']);
      const hit = media?.live || noCache ? null : await getCached(key);
      const realHit = Array.isArray(hit) ? hit.filter(c => c && !c.preview) : [];
      const cached = realHit.length >= count ? realHit.slice(0, count) : null;
      if (cached && cached.length) {
        ctx.cachedHit = true;
        ctx.runClips = cached;
        send({ type: 'start', total: cached.length, cached: true });
        for (let i = 0; i < cached.length; i++) {
          send({ type: 'clip', index: i, total: cached.length, clip: cached[i] });
        }
        send({ type: 'done', note: 'Served from recent cache.', total: cached.length, cached: true });
        close();
        return;
      }
      // Tell the client right away that work has started; setup happens below.
      const startedAt = Date.now();
      ctx.startedAt = startedAt;
      send({ type: 'start', total: count, ...(media ? { stream: { live: !!media.live, minutes: media.liveMinutes || null, duration: Math.round(media.winLen), chunks: audioChunks } } : {}), ...(ytWindowed ? { windowed: ytWindowed, note: `Clipping the first ${fmtDur(ytWindowed.processMax)} of this ${fmtDur(ytWindowed.sourceSec)} video.` } : {}) });
      if (media?.live) send({ type: 'status', step: 'capture', pct: 8, label: `Capturing the last ${media.liveMinutes || 10} min of the live stream…` });
      else send({ type: 'status', step: 'download', pct: 4, label: 'Loading video…' });
      // Clear work dirs left by killed invocations, then size this job's pull budget from the
      // /tmp space that's really free (it's shared with any other job on this instance).
      await sweepStaleTmp().catch(() => {});
      ctx.dir = await fs.mkdtemp(path.join(os.tmpdir(), 'clip-')).catch(() => null);
      ctx.tmpCap = ctx.dir ? await tmpBudget(ctx.dir, YT_MAX_FILE_BYTES) : YT_MAX_FILE_BYTES;
      if (ctx.tmpCap < YT_MAX_FILE_BYTES) console.log('tmp budget', { mb: Math.round(ctx.tmpCap / 1e6) });
      // Start transcript cache + source URL resolution together so the file pull can
      // overlap the YouTube subtitle fetch (that fetch alone can take ~60s).
      const cachedTrP = media?.live || noCache ? Promise.resolve(null) : getCachedTranscript(videoUrl).catch(() => null);
      // Cold run: start the RenderIO audio -> Whisper path at the same time as the
      // YouTube caption fetch (captions are usually blocked from Vercel). If captions
      // win, the audio result is simply ignored.
      // Download the source once (720p) right away; audio, face frames and cuts then run
      // as plain ffmpeg jobs on that file (fast seeks) instead of each re-downloading it.
      // Uploads are already direct files. If the download fails, fall back to per-job yt-dlp.
      const rioKey = process.env.RENDERIO_API_KEY;
      // Long YouTube videos are fetched as parallel time slices (see lib/slices.js).
      if (rioKey && ctx.dir && ytId && !media && !whole && shouldSlice(ytSecs) && rapidEnabled && jobsEnabled && localFfmpegAvailable()
        && !process.env.YT_DOWNLOAD_FORMAT && process.env.SLICE_DISABLE !== '1' && !(await rapidDown())) {
        ctx.slicePlan = planSlices(ytSecs, clipLength, undefined, { maxSec: processMax, maxSlices: sliceCapFor(tier) });
        ctx.sliceFmt = sliceFormat(ytSecs);
      }
      if (rioKey && media && media.viaProxy && media.youtube && ctx.dir && localFfmpegAvailable()) {
        try {
          const cap = await captureLiveWindow({
            videoUrl: media.videoUrl, audioUrl: media.audioUrl,
            start: media.winStart, len: media.winLen, dir: ctx.dir,
            proxySalt: media.proxySalt, timeoutMs: Math.max(60000, RUN_BUDGET_MS - 150000 - (Date.now() - startedAt)),
          });
          media.mp4 = true;
          media.winStart = 0;
          media.winLen = cap.duration || media.winLen;
          media.duration = cap.duration || media.duration;
          ctx.local = cap.file;
          ctx.sourceSec = cap.duration || media.winLen;
          if (cap.url) { media.videoUrl = cap.url; media.audioUrl = cap.url; }
          ctx.srcP = Promise.resolve({ url: cap.url || media.videoUrl, direct: true, blob: !!cap.url });
          console.log('yt live window ready', { mb: Math.round((cap.bytes || 0) / 1e6), sec: Math.round(ctx.sourceSec) });
          if (runEnded) { console.warn('yt live window ready after the run ended; dropping it'); return; }
        } catch (e) {
          console.warn('yt live capture failed', redactProxy(e?.message));
          try { if (ctx.dir) await fs.rm(ctx.dir, { recursive: true, force: true }); } catch {}
          await refundUsage();
          send({ type: 'error', message: isProxyBudgetError(e) ? 'YouTube live capture is paused because this month\u2019s proxy budget is used up. Upload a recording of the part you want to clip instead. This run was not counted.' : 'We could not capture this live YouTube stream (the video links YouTube gave us are locked to one connection). Upload a recording of the part you want to clip instead. This run was not counted.', code: 'upload_fallback', upload: true });
          send({ type: 'done', total: 0, real: 0, preview: 0, failed: count, refunded: true, reason: 'live capture failed' });
          close();
          return;
        }
      } else if (rioKey && media) {
        ctx.srcP = Promise.resolve({ url: media.videoUrl, direct: true });
      } else if (rioKey) {
        // A previous invocation of this job (or a recent run) may already have the source in Blob.
        // Resolve the source URL without waiting on the subtitle/transcript cache.
        ctx.srcP = (async () => {
          ctx.cachedSrc = ytId && youtubeDownloader() ? await kvGetJson(SRC_KEY(ytId)) : null;
          return await (isBlobUrl(videoUrl)
          ? Promise.resolve({ url: rioUrl, direct: true })
          : ctx.cachedSrc?.blob
            ? Promise.resolve({ url: ctx.cachedSrc.blob, direct: true, blob: true })
          : ctx.slicePlan
            ? Promise.resolve({ url: null, direct: true, sliced: true })
          : (ytId && youtubeDownloader()
              ? (async () => { try { return await (async () => {
                  const fmt = ytSourceFormat(ytSecs);
                  const u = await youtubeDownloader()(videoUrl, 150000, { format: fmt });
                  // Duration unknown (YouTube often hides it from our servers) or a heavy file:
                  // check the size and re-request a smaller tier so the pull fits the function budget.
                  const size = await remoteSize(u);
                  console.log('yt source size', { fmt, ytSecs, mb: Math.round(size / 1e6) });
                  // Duration unknown: read it from the file header and pick the right tier now,
                  // rather than pulling hundreds of MB of 720p for a 45-minute video.
                  if (!ytSecs && ctx.dir && localFfmpegAvailable() && !process.env.YT_DOWNLOAD_FORMAT) {
                    const secs = await probeRemoteDuration(u, path.join(ctx.dir, 'head.mp4'));
                    // Still unknown (or a bogus tiny value with no size to check): assume long and use the light tier.
                    const want = secs >= 30 ? ytSourceFormat(secs) : (size ? fmt : '360');
                    console.log('yt duration from header', { secs, want });
                    if (secs >= 30) ytSecs = secs;
                    // Duration was unknown when the run started, so the slice decision was skipped.
                    // Now that the header shows a long video, fetch it as time slices instead of
                    // pulling the whole file (which fails with 'source larger than 420 MB').
                    if (secs >= 30 && canSliceYt && !whole && jobId) {
                      if (secs > ytSourceMaxSec() + 1) {
                        const err = new Error(ytTooLongMessage(secs, ytSourceMaxSec()));
                        err.tooLong = true; err.upload = true;
                        throw err;
                      }
                      let sliceSecs = secs;
                      if (sliceSecs > processMax) { ytWindowed = { sourceSec: sliceSecs, processMax }; sliceSecs = processMax; ytSecs = processMax; }
                      if (shouldSlice(sliceSecs)) {
                        ctx.slicePlan = planSlices(sliceSecs, clipLength, undefined, { maxSec: processMax, maxSlices: sliceCapFor(tier) });
                        ctx.sliceFmt = sliceFormat(sliceSecs);
                        console.warn('duration from header is long; switching to slices', { ytSecs: sliceSecs, windowed: !!ytWindowed });
                        return { url: null, direct: true, sliced: true };
                      }
                    }
                    if (want !== fmt) {
                      try { return await youtubeDownloader()(videoUrl, 120000, { format: want }); }
                      catch (e) { console.warn('re-request at', want, 'failed; using', fmt, e?.message); }
                    }
                  }
                  const tiers = ['1080', '720', '480', '360'];
                  let i = tiers.indexOf(fmt);
                  if (size > YT_MAX_SOURCE_BYTES && i >= 0 && i < tiers.length - 1 && !process.env.YT_DOWNLOAD_FORMAT) {
                    // Pick the tier whose estimated size fits (each step roughly halves the bytes).
                    let est = size; while (est > YT_MAX_SOURCE_BYTES && i < tiers.length - 1) { est /= 2; i++; }
                    console.log('yt source too large; re-requesting', tiers[i]);
                    try { return await youtubeDownloader()(videoUrl, Math.max(60000, RUN_BUDGET_MS - 60000 - (Date.now() - startedAt)), { format: tiers[i] }); }
                    catch (e) { console.warn('smaller tier failed; using original', e?.message); }
                  }
                  return u;
                })(); } catch (e) {
                  // Full-file download rejected because the video is longer than the provider's
                  // default cap. Don't waste a RenderIO slot (YouTube blocks that yt-dlp).
                  if (e?.durationLimit || isDurationLimitError(e)) {
                    if (!(ytSecs > 0)) ytSecs = Math.max(0, (await resolveYoutubeSecs(ytId, videoUrl, { cache: false })) || 0);
                    // The provider only refuses a full file for length when the video is over its
                    // standard length, which slices can't get around either: tell the user plainly.
                    if (!(ytSecs > 0) || ytSecs > ytSourceMaxSec()) {
                      const err = new Error(ytTooLongMessage(ytSecs, ytSourceMaxSec()));
                      err.tooLong = true; err.upload = true;
                      throw err;
                    }
                    if (whole) { const err = new Error(WHOLE_TOO_LONG(ytSecs || 0)); err.code = 'whole_too_long'; throw err; }
                    if (ytSecs > processMax) { ytWindowed = { sourceSec: ytSecs, processMax }; ytSecs = processMax; }
                    if (shouldSlice(ytSecs) && rapidEnabled && jobsEnabled && localFfmpegAvailable()
                      && !process.env.YT_DOWNLOAD_FORMAT && process.env.SLICE_DISABLE !== '1') {
                      ctx.slicePlan = planSlices(ytSecs, clipLength, undefined, { maxSec: processMax, maxSlices: sliceCapFor(tier) });
                      ctx.sliceFmt = sliceFormat(ytSecs);
                      console.warn('full download rejected for duration; switching to slices', { ytSecs, windowed: !!ytWindowed });
                      return { url: null, direct: true, sliced: true };
                    }
                    const err = new Error(uploadFallbackMessage('youtube'));
                    err.tooLong = true;
                    err.upload = true;
                    throw err;
                  }
                  // Hosted/own downloaders all failed. Try a proxied yt-dlp (only if under the
                  // monthly bandwidth guard) before RenderIO's often-blocked unproxied yt-dlp.
                  const deadlineAt = startedAt + RUN_BUDGET_MS - 150000;
                  if (e?.capacity || Date.now() > deadlineAt - 45000) throw e;
                  if (await proxyAllowed()) {
                    try {
                      const height = Math.min(1080, Number(ytSourceFormat(ytSecs)) || 720);
                      const endSec = processMax || undefined;
                      const got = await downloadViaProxyFallback(videoUrl, {
                        dir: ctx.dir, height, endSec, jobId: jobId || ytId,
                        timeoutMs: Math.max(30000, deadlineAt - Date.now()),
                      });
                      console.log('yt source via proxy', { mb: Math.round((got.bytes || 0) / 1e6), height });
                      // The proxied file sits in the private Blob store: hand RenderIO / ffmpeg a presigned URL.
                      return await toRenderUrl(got.url);
                    } catch (pe) {
                      if (!isProxyBudgetError(pe)) console.warn('proxied yt-dlp failed; trying RenderIO', redactProxy(pe?.message));
                    }
                  }
                  console.warn('youtube downloader failed; trying RenderIO', e?.message);
                  return renderioRunRetry({ input_urls: { in_video: videoUrl }, format_selector: '720p' }, 'out_video', rioKey, 90000, { deadlineAt });
                } })()
              : (async () => {
                  // Facebook: resolve share links to the canonical reel/video URL, try the hosted
                  // download API first (RenderIO's yt-dlp is often blocked by Facebook), then RenderIO.
                  let dl = videoUrl;
                  let fbProxyTried = false;
                  // Xiaohongshu / RedNote needs a login: every downloader refuses it, so don't spend ~30 s and API calls finding that out.
                  if (isUnsupportedSite(videoUrl)) throw new Error('unsupported site (Xiaohongshu / RedNote needs a login)');
                  if (isFacebookUrl(videoUrl)) {
                    dl = await resolveFacebookUrl(videoUrl);
                    if (dl !== videoUrl) console.log('facebook link resolved', { from: videoUrl, to: dl });
                    // Order: residential-proxy yt-dlp (Facebook blocks datacenter IPs) -> our own downloader
                    // service (if DOWNLOADER_URL is set) -> hosted download API -> RenderIO below.
                    const fbDeadline = startedAt + RUN_BUDGET_MS - 150000;
                    if (Date.now() < fbDeadline - 45000 && await proxyAllowed().catch(() => false)) {
                      try {
                        const got = await downloadViaProxyFallback(dl, { dir: ctx.dir, height: 720, jobId: jobId || 'fb', maxFilesizeMb: Number(process.env.PROXY_GENERIC_MAX_MB || 150),
                          timeoutMs: Math.min(75000, Math.max(30000, fbDeadline - Date.now())) });
                        console.log('facebook source via proxy yt-dlp', { mb: Math.round((got.bytes || 0) / 1e6) });
                        fbProxyTried = true;
                        // The proxied file sits in the private Blob store: hand RenderIO / ffmpeg a presigned URL.
                        return await toRenderUrl(got.url);
                      } catch (pe) { fbProxyTried = true; if (!isProxyBudgetError(pe)) console.warn('facebook proxied yt-dlp failed; trying next downloader', redactProxy(pe?.message)); }
                    }
                    if (downloaderEnabled && Date.now() < fbDeadline) {
                      try { const u = await downloadViaService(dl, Math.min(90000, Math.max(30000, fbDeadline - Date.now()))); console.log('facebook source via downloader service'); return u; }
                      catch (e) { console.warn('facebook downloader service failed; trying download api', e?.message); }
                    }
                    if (downloadApiEnabled || rapidEnabled) {
                      try { const u = await downloadFacebookViaApi(dl, 90000); console.log('facebook source via download api'); return u; }
                      catch (e) { console.warn('facebook download api failed; trying RenderIO', e?.message); }
                    }
                  }
                  // Retries with backoff on SOURCE_RATE_LIMITED / 429 / 5xx / timeouts, within the run budget.
                  const deadlineAt = startedAt + RUN_BUDGET_MS - 120000;
                  try {
                    return await renderioRunRetry({ input_urls: { in_video: dl }, format_selector: '720p' }, 'out_video', rioKey, 120000, { deadlineAt })
                      // Some sites (e.g. Facebook reels/shares) have no format matching '720p': retry with yt-dlp's default pick.
                      .catch((e) => { if (e?.capacity || isTransientRenderioError(e) || isSourceUnavailableError(e)) throw e; console.warn('720p download failed, retrying default format', e?.message); return renderioRun({ input_urls: { in_video: dl } }, 'out_video', rioKey, 120000); });
                  } catch (e) {
                    if (e?.capacity) throw e;
                    let lastErr = e;
                    // RenderIO failed: try the hosted download API (if configured and not already tried).
                    if (!isFacebookUrl(videoUrl) && (downloadApiEnabled || rapidEnabled) && Date.now() < deadlineAt) {
                      console.warn('renderio download failed; trying download api', e?.message);
                      try { return await downloadFacebookViaApi(dl, Math.min(90000, Math.max(30000, deadlineAt + 60000 - Date.now()))); }
                      catch (e2) { lastErr = e2; console.warn('download api failed too', e2?.message); }
                    }
                    // Last resort for TikTok / Instagram / Facebook / other sites: yt-dlp through the
                    // residential proxy (size-capped so one long video can't eat the monthly budget).
                    if (!fbProxyTried && Date.now() < deadlineAt + 15000 && await proxyAllowed().catch(() => false)) {
                      try {
                        const got = await downloadViaProxyFallback(dl, { dir: ctx.dir, height: 720, jobId: jobId || 'src', maxFilesizeMb: Number(process.env.PROXY_GENERIC_MAX_MB || 150),
                          timeoutMs: Math.min(90000, Math.max(30000, deadlineAt + 60000 - Date.now())) });
                        console.log('source via proxy yt-dlp', { mb: Math.round((got.bytes || 0) / 1e6) });
                        return await toRenderUrl(got.url);
                      } catch (pe) { console.warn('proxied yt-dlp failed', redactProxy(pe?.message)); }
                    }
                    throw lastErr;
                  }
                })())
              .then(u => (u && typeof u === 'object' && u.sliced) ? u : ({ url: u, direct: true }))
              .catch((e) => { console.warn('source download failed', e?.message); if (e?.capacity) ctx.capacity = true; if (e?.tooLong || e?.code === 'whole_too_long') ctx.srcTooLong = { message: e.message, code: e.code === 'whole_too_long' ? 'whole_too_long' : 'too_long' }; ctx.srcFailed = e?.message || 'download failed'; if (isSourceUnavailableError(e)) ctx.srcUnavailable = true; return { url: rioUrl, direct: false }; }));
        })();
      }
      const cachedTr = await cachedTrP;
      if (!cachedTr && ytId && !media && subtitlesEnabled && (!cont || jobId)) ctx.subsP = startJobSubtitles(ctx, { jobId, cont, videoUrl });
      if (rioKey && !media) {
        // Fail fast: if the link can't be downloaded, every per-clip yt-dlp fallback hangs
        // the same way, so stop now, refund the run and tell the user clearly.
        if (!isBlobUrl(videoUrl)) {
          await ctx.srcP;
          if (ctx.srcFailed) {
            try { if (ctx.dir) await fs.rm(ctx.dir, { recursive: true, force: true }); } catch {}
            await refundUsage();
            if (!ctx.srcUnavailable) await reportError('generate:download', ctx.capacity ? 'at RenderIO capacity' : 'source download failed: ' + ctx.srcFailed, videoUrl).catch(() => {}); // a removed/private video is the link's problem, not an outage
            if (ctx.srcTooLong || /exceeds the standard duration|extended duration permission/i.test(ctx.srcFailed)) {
              const tl = ctx.srcTooLong || { message: ytTooLongMessage(ytSecs, ytSourceMaxSec()), code: 'too_long' };
              send({ type: 'error', message: tl.message, code: tl.code, upload: true });
              send({ type: 'done', total: 0, real: 0, preview: 0, failed: count, refunded: true, reason: 'too long', code: tl.code });
              close();
              return;
            }
            const timedOut = /timeout|too slowly|SOURCE_RATE_LIMITED|429/.test(ctx.srcFailed || '');
            const unsupported = !ytId && isUnsupportedSite(videoUrl);
            const kind = ctx.srcUnavailable ? 'unavailable' : ytId ? (timedOut ? 'slow' : 'youtube') : unsupported ? 'unsupported' : isFacebookUrl(videoUrl) ? 'facebook' : 'generic';
            const msg = uploadFallbackMessage(kind);
            send({ type: 'error', message: ctx.capacity ? CAPACITY_MESSAGE : msg, code: ctx.capacity ? 'capacity' : ctx.srcUnavailable ? 'unavailable_video' : unsupported ? 'unsupported_site' : 'upload_fallback', upload: !ctx.capacity });
            send({ type: 'done', total: 0, real: 0, preview: 0, failed: count, refunded: true, reason: kind });
            close();
            return;
          }
          // YouTube via the download API: pull the file into /tmp once and do audio + per-clip
          // segments locally, so RenderIO never has to fetch the whole (possibly huge) source.
          // Without a local ffmpeg binary, skip local prep and let RenderIO's ffmpeg fetch the source.
          if (ytId && youtubeDownloader() && ctx.dir && !localFfmpegAvailable()) console.error('[ffmpeg] local binary missing; using RenderIO for this run');
          if (ytId && ctx.dir && (await ctx.srcP).sliced) {
            let plan = ctx.slicePlan;
            const fmt = ctx.sliceFmt;
            // With hops left, pull until near the budget and hand off; the last hop must leave
            // room for transcript + cuts, so it only tops up what's missing.
            // (Measured from the request start, which is what the watchdog and the 300s limit use.)
            const deadline = reqStart + (canHop ? RUN_BUDGET_MS - 30000 : Math.min(RUN_BUDGET_MS - 150000, 120000));
            send({ type: 'status', step: 'download', pct: 8, parts: plan.slices.length, hop, label: 'Loading video…' });
            const start = (o) => ytJobs.start(o);
            let got = null;
            try {
              // On the last hop, read the slices already saved in Blob even if one is still missing, so the run
              // continues with a partial set instead of giving up with every slice deferred.
              got = await fetchSlices({ videoUrl, ytId, jobId, fmt, plan, dir: ctx.dir, deadline, start, poll: ytJobs.poll, maxBytes: ctx.tmpCap, deferBlob: canHop,
                blobHeaders: { Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}` },
                onProgress: (s) => {
                  const pct = s.total ? Math.min(85, Math.round(8 + 72 * s.have / s.total)) : 8;
                  send({ type: 'status', step: 'download', pct, have: s.have, parts: s.total, hop, label: `Loading video… ${s.have} of ${s.total} parts` });
                } });
            } catch (e) {
              console.warn('slices failed', e?.message);
              // A full /tmp in this invocation: a fresh hop has a clean disk and can keep going.
              if (e?.tooBig && canHop) { await handOff(); return; }
            }
            const have = got?.files?.size || 0;
            const minHave = Math.min(2, plan.slices.length);
            if (got?.stats?.durationLimit && have < minHave) {
              // Over the downloader's standard length: no hop or retry can fix it.
              try { await fs.rm(ctx.dir, { recursive: true, force: true }); } catch {}
              await refundUsage();
              const msg = ytTooLongMessage(ytWindowed?.sourceSec || ytSecs, ytSourceMaxSec());
              send({ type: 'error', message: msg, code: 'too_long', upload: true });
              send({ type: 'done', total: 0, real: 0, preview: 0, failed: count, refunded: true, reason: 'too long', code: 'too_long' });
              close();
              return;
            }
            // Prefer finishing every slice while hops remain; the last hop continues with whatever arrived.
            // Only hop when provider jobs are still preparing (pending) — if every missing slice failed
            // outright, a fresh invocation fails the same way (this used to chain hops every ~2s
            // until Vercel's loop protection answered 508).
            const inFlight = (got?.stats?.pending || 0) + (got?.stats?.deferred || 0);
            if (got?.stats?.noSpace && got.missing.length && canHop) { await handOff(); return; }
            if (got && got.missing.length && canHop && (have < plan.slices.length) && (inFlight > 0 || have === 0 && !got.stats?.failed)) { await handOff(); return; }
            // Every slice refused outright by the provider (no job still preparing): pull the light
            // source once through the residential proxy instead of failing the run.
            if ((!got || have < minHave) && !got?.stats?.durationLimit && (!got || (got.stats?.failed && !got.stats?.pending))) {
              send({ type: 'status', step: 'download', pct: 10, hop, label: 'Loading video (backup route)…' });
              const rescued = await rescueSlicesViaProxy({ videoUrl, plan, fmt, dir: ctx.dir, jobId: jobId || ytId, maxBytes: ctx.tmpCap,
                deadline: reqStart + RUN_BUDGET_MS - 150000, allowed: proxyAllowed, fetchSource: downloadViaProxyFallback })
                .catch((e) => { console.warn('proxy rescue failed', redactProxy(e?.message)); return null; });
              if (rescued) {
                for (const f of (got?.files?.values?.() || [])) await fs.rm(f, { force: true }).catch(() => {});
                plan = rescued.plan; ctx.slicePlan = plan; got = rescued.got;
              }
            }
            if (!got || (got.files?.size || 0) < Math.min(2, plan.slices.length)) {
              console.warn('slices incomplete; giving up', { ytId, hop, missing: got?.missing?.length ?? -1, have, n: plan.slices.length, failed: got?.stats?.failed || 0, pending: got?.stats?.pending || 0 });
              try { await fs.rm(ctx.dir, { recursive: true, force: true }); } catch {}
              await refundUsage();
              const outright = !!(got?.stats?.failed && !got?.stats?.pending);
              send({ type: 'error', message: uploadFallbackMessage(outright ? 'youtube' : 'slow'), code: 'upload_fallback', reason: outright ? 'download_blocked' : 'download_slow', upload: true });
              send({ type: 'done', total: 0, real: 0, preview: 0, failed: count, refunded: true, reason: 'download slow' });
              close();
              return;
            }
            if (got.missing.length) {
              console.warn('slices partial; continuing', { ytId, hop, have, missing: got.missing.length, n: plan.slices.length });
              send({ type: 'status', step: 'download', pct: Math.round(100 * have / plan.slices.length), have, parts: plan.slices.length, partial: true, label: `Loaded ${have} of ${plan.slices.length} parts — clipping what we have…` });
            }
            // Parts we have are in Blob; a fresh invocation re-reads them in seconds.
            if (!got.missing.length && !plan.rescued && Date.now() - startedAt > HANDOFF_AFTER_MS && canHop) { await handOff(); return; }

            const t1 = Date.now();
            if (!cachedTr) ctx.localAudio = await buildSliceAudio(plan, got.files, path.join(ctx.dir, 'audio.mp3')).catch((e) => { console.warn('slice audio failed', e?.message); return null; });
            ctx.sliced = { plan, files: got.files, fmt };
            // Any available slice is enough to take the local path. Using only k=0 skipped
            // local rendering whenever the first slice was the one still missing.
            ctx.local = got.files.get(0) || [...got.files.values()][0] || null;
            ctx.sourceSec = plan.dur;
            console.log('sliced source', { ytId, fmt, parts: plan.slices.length, hop, audioMs: Date.now() - t1, ms: Date.now() - startedAt });
          } else if (ytId && youtubeDownloader() && ctx.dir && localFfmpegAvailable()) {
            const src = await ctx.srcP;
            const file = path.join(ctx.dir, 'src.mp4');
            const t0 = Date.now();
            try {
              // Reserve a small buffer for duration probe + handoff, not a full transcription window.
              // A slow-but-progressing pull can finish and hand off once the file is in Blob.
              const left = Math.max(30000, RUN_BUDGET_MS - 15000 - (Date.now() - startedAt));
              let res;
              if (src.blob) res = await downloadToFile(src.url, file, left, { Authorization: `Bearer ${process.env.BLOB_READ_WRITE_TOKEN}` }, null, ctx.tmpCap);
              else {
                try { res = await downloadToFile(src.url, file, left, {}, cont ? null : `sources/${ytId}.mp4`, ctx.tmpCap); }
                catch (e) {
                  if (!e?.tooBig || process.env.YT_DOWNLOAD_FORMAT) throw e;
                  // Bigger than /tmp allows (usually a long video whose duration YouTube hid): pull the 360p tier instead.
                  await fs.rm(file, { force: true }).catch(() => {});
                  console.warn('yt source too big; retrying at 360p', e.message);
                  const left2 = RUN_BUDGET_MS - 15000 - (Date.now() - startedAt);
                  if (left2 < 60000) throw e;
                  const u360 = await youtubeDownloader()(videoUrl, Math.min(90000, left2 - 30000), { format: '360' });
                  res = await downloadToFile(u360, file, RUN_BUDGET_MS - 15000 - (Date.now() - startedAt), {}, cont ? null : `sources/${ytId}.mp4`, ctx.tmpCap);
                }
              }
              if (res.blobUrl) kvSetJson(SRC_KEY(ytId), { blob: res.blobUrl }, 30 * 24 * 3600).catch(() => {});
              ctx.sourceSec = await probeDuration(file);
              console.log('local source', { ms: Date.now() - t0, bytes: res.size, sec: ctx.sourceSec, fromBlob: !!src.blob, region: process.env.VERCEL_REGION || 'local', MBps: res.size ? +(res.size / 1e6 / Math.max(0.001, (Date.now() - t0) / 1000)).toFixed(2) : 0 });
              ctx.local = file;
              // Not enough time left in this invocation for transcription + cuts: hand the job to a
              // fresh invocation, which picks the source up from Blob and continues the same job.
              if (canHop && res.blobUrl && Date.now() - startedAt > HANDOFF_AFTER_MS) {
                await handOff();
                return;
              }
            } catch (e) {
              console.warn('local source download failed', e?.message);
              // Keep the saved source when only this instance's disk was short; drop it if it's unreadable.
              if (src.blob && !e?.tooBig) kvSetJson(SRC_KEY(ytId), {}, 1).catch(() => {});
            }
            if (!ctx.local) {
              try { await fs.rm(ctx.dir, { recursive: true, force: true }); } catch {}
              await refundUsage();
              send({ type: 'error', message: uploadFallbackMessage('slow'), code: 'upload_fallback', upload: true });
              send({ type: 'done', total: 0, real: 0, preview: 0, failed: count, refunded: true, reason: 'download slow' });
              close();
              return;
            }
            if (whole && ctx.sourceSec > WHOLE_MAX_SEC + 0.5) {
              try { await fs.rm(ctx.dir, { recursive: true, force: true }); } catch {}
              await refundUsage();
              send({ type: 'error', message: WHOLE_TOO_LONG(ctx.sourceSec), code: 'whole_too_long' });
              send({ type: 'done', total: 0, real: 0, preview: 0, failed: count, refunded: true, reason: 'too long', code: 'whole_too_long' });
              close();
              return;
            }
            if (whole && ctx.sourceSec > 0) clipLength = Math.max(1, Math.ceil(ctx.sourceSec));
          }
        }
      }
      let audioP = null;
      if (media && !cachedTr && rioKey && process.env.GROQ_API_KEY && !ctx.local) {
        // Split the window into <=60 min chunks, transcribe them in parallel, merge in source time.
        const n = Math.max(1, Math.ceil(media.winLen / STREAM_CHUNK_SEC));
        const step = media.winLen / n;
        ctx.chunks = Array.from({ length: n }, (_, k) => ({ start: media.winStart + k * step, len: step }));
        audioP = Promise.all(ctx.chunks.map(ch => streamChunkTranscript(media.audioUrl, ch.start, ch.len, 150000, !!media.mp4)
          .catch((e) => { console.warn('stream chunk failed', ch.start, e?.message); if (e?.capacity) ctx.capacity = true; return EMPTY_TRANSCRIPT; })))
          .then(parts => {
            ctx.chunkTranscripts = parts;
            const segments = parts.flatMap(p => p.segments);
            return { text: segments.map(x => x.text).join(' '), segments };
          });
      } else if (!cachedTr && (ctx.local || ctx.localAudio)) {
        // YouTube captions (RapidAPI) first; Groq Whisper (hourly quota) then Gemini as fallbacks.
        audioP = (ctx.subsP || Promise.resolve(EMPTY_TRANSCRIPT)).then(sub => sub?.segments?.length
          ? sub
          : localTranscript(ctx.localAudio || ctx.local, ctx.dir, process.env.GROQ_API_KEY ? transcribeBuffer : async () => EMPTY_TRANSCRIPT, {
              maxSec: Number(process.env.GROQ_RUN_MAX_SEC || 2400), reserve: reserveAudioSec, release: releaseAudioSec, fallback: geminiTranscribe,
            })).catch((e) => { if (e?.code === 'no_audio') console.info('local transcript skipped: source has no audio track'); else console.warn('local transcript failed', e?.message); return EMPTY_TRANSCRIPT; });
      } else if (!cachedTr && ctx.srcP && process.env.GROQ_API_KEY) {
        audioP = ctx.srcP.then(src => audioTranscript(src.url, 120000, src.direct)).catch((e) => { console.warn('audio transcript failed', e?.message); return EMPTY_TRANSCRIPT; });
      }
      // Whisper gives true per-word timings (captions pop on the spoken word); YouTube
      // captions only give phrase timings. Prefer Whisper whenever the audio job runs.
      if (audioP) {
        send({ type: 'status', step: 'transcript', detail: 'audio' });
        const [w, yt] = await Promise.all([audioP, ytId && !media ? fetchTranscript(videoUrl) : EMPTY_TRANSCRIPT]);
        ctx.transcript = w?.segments?.length ? w : yt;
        ctx.transcriptSource = w?.segments?.length ? 'whisper' : yt?.segments?.length ? 'youtube' : null;
      } else {
        ctx.transcript = cachedTr || (ytId ? await fetchTranscript(videoUrl) : EMPTY_TRANSCRIPT);
        ctx.transcriptSource = cachedTr ? 'cache' : ctx.transcript?.segments?.length ? 'youtube' : null;
      }
      try {
        if (process.env.RENDERIO_API_KEY) {
          // RenderIO handles download + cut. If captions were blocked, use the
          // Whisper word timestamps that are already being produced.
          if (!ctx.transcript?.segments?.length && audioP) {
            send({ type: 'status', step: 'transcript', detail: 'audio' });
            ctx.transcript = await audioP;
            ctx.transcriptSource = ctx.transcript?.segments?.length ? 'whisper' : null;
          }
        } else if (ctx.dir) {
          send({ type: 'status', step: 'download' });
          const dl = await downloadSource(videoUrl, ctx.dir);
          ctx.source = dl?.path || null;
          ctx.downloadError = dl?.error || null;
          if (ctx.source) {
            const audio = path.join(ctx.dir, 'audio.mp3');
            const ffmpeg = ffmpegPath();
            if (ffmpeg) {
              try {
                await exec(ffmpeg, ['-y', '-i', ctx.source, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '64k', audio]);
                ctx.transcript = await transcribe(audio);
              } catch {}
            }
          }
        }
      } catch {}

      // Last-chance transcript before falling back to heuristic scores: retry the
      // YouTube captions once more, then one fresh audio->Whisper pass if time allows.
      if (!ctx.transcript?.segments?.length && ytId) {
        const again = await fetchTranscript(videoUrl, 1);
        if (again.segments.length) { ctx.transcript = again; ctx.transcriptSource = 'youtube'; }
      }
      if (!ctx.transcript?.segments?.length && ctx.srcP && !ctx.local && process.env.GROQ_API_KEY && Date.now() - startedAt < 120000) {
        send({ type: 'status', step: 'transcript', detail: 'audio-retry' });
        const src = await ctx.srcP;
        const w = await audioTranscript(src.url, 90000, src.direct).catch((e) => { console.warn('audio transcript retry failed', e?.message); return EMPTY_TRANSCRIPT; });
        if (w?.segments?.length) { ctx.transcript = w; ctx.transcriptSource = 'whisper'; }
      }
      if (!cachedTr && ctx.transcript?.segments?.length) setCachedTranscript(videoUrl, ctx.transcript).catch(() => {});
      send({ type: 'status', step: 'scoring', pct: 80, hasTranscript: !!ctx.transcript?.text, label: 'Scoring moments…' });
      let scored = ctx.resumeHq?.clips?.length ? { clips: ctx.resumeHq.clips } : null;
      if (whole && !scored) {
        // No highlight picking: one clip from 0s for the whole length. One Gemini call only for title/caption.
        const r = ctx.transcript?.text ? await scoreMoments(ctx.transcript, videoUrl, clipFormat, aiStyle, clipLength, 1).catch(() => null) : null;
        const g = r?.clips?.[0] || {};
        scored = { clips: [{ ...g, title: g.title || 'Full video', startSec: 0, whole: true, ...(g.score ? {} : heuristicScore(0)) }] };
      }
      // Long non-stream transcripts (e.g. 45 min+ YouTube) are scored in 20-min windows too,
      // so the prompt isn't truncated to the opening and clips come from across the video.
      const segsT = ctx.transcript?.segments || [];
      if (!media && segsT.length && segsT[segsT.length - 1].end - segsT[0].start > 25 * 60) {
        const W = 20 * 60;
        const groups = new Map();
        for (const sg of segsT) { const g = Math.floor(sg.start / W); if (!groups.has(g)) groups.set(g, []); groups.get(g).push(sg); }
        ctx.chunkTranscripts = [...groups.values()].map(sgs => ({ text: sgs.map(x => x.text).join(' '), segments: sgs }));
      }
      if (whole || ctx.resumeHq?.clips?.length) {
        // scored above
      } else if ((media || (ctx.chunkTranscripts && ctx.chunkTranscripts.length > 1)) && ctx.transcript?.segments?.length) {
        // Score each chunk on its own (keeps prompts small and parallel), then keep the best
        // non-overlapping moments across the whole stream.
        const winStartS = media ? media.winStart : 0;
        const winEnd = media ? media.winStart + media.winLen : (ctx.sourceSec || segsT[segsT.length - 1].end);
        const parts = (ctx.chunkTranscripts && ctx.chunkTranscripts.length > 1) ? ctx.chunkTranscripts : [ctx.transcript];
        const scoreChunk = async (tr) => {
          if (!tr?.segments?.length) return [];
          let r = await scoreWithGemini(tr, videoUrl, clipFormat, aiStyle, clipLength, count);
          if (!r && Date.now() - startedAt < 170000) r = await scoreWithGemini(tr, videoUrl, clipFormat, aiStyle, clipLength, count);
          const lo = tr.segments[0].start, hi = tr.segments[tr.segments.length - 1].end;
          return (r?.clips || []).filter(c => c.startSec >= lo - 5 && c.startSec <= hi);
        };
        // Groq first, over the whole transcript: it splits it into free-tier-sized windows itself
        // (a handful of calls for the whole run instead of one per 20-minute chunk). Gemini per chunk only if Groq can't.
        let groqPicks = null;
        try {
          const g = await scoreWithGroq(ctx.transcript, { videoUrl, format: clipFormat, style: aiStyle, length: clipLength, count });
          if (g?.clips?.length) { for (const u of g.usage || []) meterGroq('score', u); groqPicks = g.clips; }
        } catch (e) { console.warn('groq scoring error', e?.message); }
        const fallbackPicks = groqPicks ? [] : (await Promise.all(parts.map(scoreChunk))).flat();
        // Give long videos the same chance as short ones to wait out a short Groq free-tier
        // window before using heuristic scores.
        if (!groqPicks && !fallbackPicks.length && process.env.GROQ_API_KEY) {
          const elapsed = Date.now() - reqStart;
          const waitMs = Math.min(60000, (canHop ? 230000 : 140000) - elapsed);
          if (waitMs > 15000) {
            try {
              console.log('long video scoring retry', { waitMs });
              const g = await scoreWithGroq(ctx.transcript, { videoUrl, format: clipFormat, style: aiStyle, length: clipLength, count, maxWaitMs: waitMs, timeoutMs: waitMs + 35000 });
              if (g?.clips?.length) { for (const u of g.usage || []) meterGroq('score', u); groqPicks = g.clips; }
            } catch (e) { console.warn('groq scoring retry error', e?.message); }
          }
        }
        const all = (groqPicks || fallbackPicks)
          .map(c => ({ ...c, startSec: Math.max(winStartS, Math.min(Number(c.startSec) || 0, winEnd - clipLength)) }))
          .sort((a, b) => (b.score || 0) - (a.score || 0));
        const picked = [];
        for (const c of all) {
          if (picked.length >= count) break;
          if (picked.every(p => Math.abs(p.startSec - c.startSec) >= clipLength)) picked.push(c);
        }
        scored = picked.length ? { clips: picked } : null;
      } else {
        scored = ctx.transcript?.text ? await scoreMoments(ctx.transcript, videoUrl, clipFormat, aiStyle, clipLength, count) : null;
        if (!scored && ctx.transcript?.text && Date.now() - startedAt < 170000) {
          // One retry. Groq's free tier usually says "no capacity for ~40s" (the per-minute token
          // window of a busy model), which is longer than a normal call waits, so an immediate retry
          // failed the same way and the run fell back to heuristic scores. Wait for the window when
          // there's time: a later hop can still finish the cuts, so allow more when hand-offs remain.
          const elapsed = Date.now() - reqStart;
          const waitMs = Math.min(60000, (canHop ? 230000 : 140000) - elapsed);
          const groqOpts = waitMs > 15000 ? { maxWaitMs: waitMs, timeoutMs: waitMs + 35000 } : {};
          scored = await scoreMoments(ctx.transcript, videoUrl, clipFormat, aiStyle, clipLength, count, groqOpts);
        }
      }
      // Only a real scoring failure is alert-worthy; no transcript is an expected fallback (log only).
      if (!scored?.clips?.length) {
        if (ctx.transcript?.text) reportError('generate:score', new Error('Groq and Gemini scoring both failed; used heuristic scores'), videoUrl).catch(() => {});
        else console.warn('generate: no transcript; used heuristic scores', videoUrl);
      }
      const base = scored?.clips?.length ? scored.clips.slice(0, count).map(c => ({ ...c, scored: true })) : unscoredClips(count);
      // Sliced video: every clip is rendered from its own best-quality cut (1080p/720p jobs for
      // just its time range, started now in parallel). If the cuts aren't in by the deadline, hand
      // the job (picked clips, caption words and job URLs) to a fresh invocation that keeps polling
      // the same jobs. The light slice is only used on the final allowed hop, as a last resort.
      if (ctx.sliced && HQ_FORMATS.length) {
        const L = Number(clipLength);
        if (ctx.resumeHq) console.log('hq resume', { hop, clips: base.length });
        await Promise.all(base.map(async (c) => {
          if (autoSubtitles !== false && !c._presetWords) c._presetWords = wordsInWindow(ctx.transcript, Number(c.startSec || 0), L);
          if (!c._hq) c._hq = await startHqJobs({ start: (o) => ytJobs.start(o), clipStart: Number(c.startSec || 0), len: L, dur: ctx.sourceSec });
        }));
        // A cut that is ready but whose download keeps aborting (the host serves ~0.3 MB/s at times)
        // used to be retried at 1080p on every hop (up to 6 hops, ~15-20 min). From the second hop on
        // try the smaller 720p file first, and after HQ_MAX_HOPS hops settle for the light slice.
        const hqTry = Number(ctx.resumeHq?.tries || 0); // hops already spent waiting on / downloading the cuts
        const finalHop = !canHop || hqTry >= Number(process.env.HQ_MAX_HOPS || 3);
        const hqOrder = hqTry >= 1 ? [...HQ_FORMATS].reverse() : HQ_FORMATS;
        ctx.hqDeadline = reqStart + RUN_BUDGET_MS - Number(process.env.HQ_RENDER_RESERVE_MS || 110000);
        // Free /tmp for the 1080p/720p cuts: keep only the slices a picked clip may fall back to.
        if (ctx.sliced.files?.size) {
          const pr = await pruneSlicesForClips(ctx.sliced, base.map(c => Number(c.startSec || 0)), L, { extra: [ctx.localAudio] }).catch(() => null);
          if (ctx.localAudio) ctx.localAudio = null;
          if (pr?.removed) console.log('slices pruned', { removed: pr.removed, kept: pr.kept });
        }
        send({ type: 'status', step: 'cutting', total: base.length });
        const results = await Promise.all(base.map((c, i) => fetchHqClip({ hq: c._hq, clipStart: Number(c.startSec || 0), len: L, dir: ctx.dir, tag: `${i}`,
          deadline: ctx.hqDeadline, poll: ytJobs.poll, start: (o) => ytJobs.start(o), formats: hqOrder })
          .catch((e) => { console.warn('hq cut not ready', { i, hop, timeout: !!e?.timeout, err: String(e?.message || e).slice(0, 160) }); return { err: e }; })));
        const waiting = results.some(r => r.err?.timeout);
        if (waiting && !finalHop) {
          // Keep only what the next invocation needs (no file paths, no full transcript).
          const clipsState = base.map(({ _hq, _presetWords, ...c }) => ({ ...c, _hq, _presetWords }));
          await touchJob(jobId, { hq: { clips: clipsState, tries: hqTry + 1 } });
          await handOff();
          return;
        }
        ctx.hq = results.map(r => (r.err ? null : r));
        const low = results.filter(r => r.err).length;
        if (low) console.warn('LOW-RES FALLBACK: rendering from the light slice', { ytId, hop, clips: low, of: base.length, fmt: ctx.sliced.fmt });
        console.log('hq clips', { ytId, hop, ok: results.length - low, of: results.length, fmts: results.map(r => r.fmt || null) });
      }

      send({ type: 'status', step: 'cutting', total: base.length });
      // Cut all requested clips in parallel; each one streams to the client the
      // moment its job finishes (a 1-clip run streams that clip and ends right after).
      // At most 4 RenderIO jobs in flight; the first ones start immediately.
      const results = await mapLimit(base, 4, async (c, i) => {
        try {
          const clip = await runOne(c, i);
          if (clip.preview) {
            // Never ship a stock sample as if it were the user's clip.
            send({ type: 'error', index: i, message: ctx.downloadError || 'cut failed' });
            return null;
          }
          send({ type: 'clip', index: i, total: base.length, clip });
          return clip;
        } catch (e) {
          send({ type: 'error', index: i, message: e?.message || 'cut failed' });
          return null;
        }
      });
      const clips = results.filter(Boolean);
      if (ctx.clipSrcs?.length) await recordClipSources(ytId, ctx.clipSrcs).catch((e) => console.warn('clip source record failed', e?.message));
      ctx.runClips = clips;
      ctx.runFailed = base.length - clips.length;
      if (clips.length && !media?.live) await setCached(key, clips);
      try { if (ctx.dir) await fs.rm(ctx.dir, { recursive: true, force: true }); } catch {}
      const real = clips.length;
      if (!real) {
        await refundUsage();
        if (!runEnded) await reportError('generate', ctx.capacity ? 'at RenderIO capacity' : (ctx.downloadError || 'no clips produced'), videoUrl);
        const why = ctx.downloadError || 'Video processing is unavailable right now.';
        send({ type: 'error', message: ctx.capacity ? CAPACITY_MESSAGE : `No clips could be made from that video (${String(why).slice(0, 200)}). Upload the MP4 instead to keep your settings, or try another link. This run was not counted.`, code: ctx.capacity ? 'capacity' : 'upload_fallback', upload: !ctx.capacity });
        send({ type: 'done', total: 0, real: 0, preview: 0, failed: base.length, refunded: true, reason: why });
        close();
        return;
      }
      send({
        type: 'done',
        note: [ytWindowed ? `Clipped from the first ${fmtDur(ytWindowed.processMax)} of this ${fmtDur(ytWindowed.sourceSec)} video.` : '', real ? 'Cut from your source video.' : (ctx.downloadError || 'Preview clips.'), ctx.sliced && ctx.sliced.plan && ctx.sliced.files && ctx.sliced.files.size < ctx.sliced.plan.slices.length ? `Used ${ctx.sliced.files.size} of ${ctx.sliced.plan.slices.length} downloaded parts.` : ''].filter(Boolean).join(' '),
        total: clips.length,
        real,
        preview: clips.length - real,
        failed: base.length - clips.length,
        reason: real ? null : (ctx.downloadError || 'Video processing is unavailable right now.'),
      });
      close();
      } catch (e) {
        if (runEnded) {
          // The time-budget watchdog already refunded and answered this run; work that kept going
          // afterwards (its /tmp was already cleaned up) is not a new failure.
          console.warn('generate: late failure after the run ended', String(e?.message || e).slice(0, 160));
          return;
        }
        console.error('generate stream failed', e);
        await reportError('generate', e, videoUrl);
        await refundUsage().catch(() => {});
        send({ type: 'error', message: e?.message || 'generate failed' });
        send({ type: 'done', note: 'Stopped early.', total: 0 });
        close();
      }
      }).finally(async () => {
        if (hb) clearInterval(hb);
        clearTimeout(watchdog);
        if (writer && !handedOff) { await writer.flush(); await touchJob(jobId, { done: true }); }
        close();
      }).finally(() => saveRun({
        at: t0, ms: Date.now() - t0, video: youtubeId(videoUrl) || String(videoUrl).slice(0, 120),
        requested: count, clipLength, tier, cached: !!ctx.cachedHit,
        transcript: ctx.transcriptSource || null,
        clips: (ctx.runClips || []).map(c => ({ score: c.viralScore || 0, scored: c.scored !== false })),
        failed: ctx.runFailed || 0,
        meter,
      }));
      // Keep the function alive until the job finishes even if the client disconnects.
      try { waitUntil(Promise.race([work, stopP])); } catch {}
      return undefined;
    },
    cancel() { /* client went away; the job keeps running and stays resumable */ },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'no-cache, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
  } catch (e) {
    console.error('generate failed', e);
    await reportError('generate', e);
    return NextResponse.json({ success: false, message: e?.message || 'generate failed' }, { status: 500 });
  }
}
