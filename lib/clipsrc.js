// Per-clip source copies for long (sliced) YouTube videos.
//
// A sliced generate run never stores the whole source in Blob (ysrc2:<id> stays empty): each
// clip is rendered from its own best-quality cut, uploaded to Blob as a short stream-copy
// segment. The Studio re-render used to fall back to the plain YouTube link, which RenderIO
// can't download ("(in_video): The video couldn't be downloaded."). The generate run now
// remembers each clip's segment (blob URL + the source time range it covers) under
// yseg1:<ytId>, and /api/rerender renders from the segment that covers the requested range.
import fs from 'node:fs/promises';
import { kvGetJson, kvSetJson } from './kv';
import { sliceFor } from './slices';

export const CLIP_SRC_KEY = (ytId) => `yseg1:${ytId}`;
export const CLIP_SRC_TTL_SEC = 30 * 24 * 3600; // same lifetime as whole-source copies
const CLIP_SRC_MAX = 60; // newest entries kept per video
const FMT_RANK = (f) => Number(String(f || '').replace(/\D/g, '')) || 0;

const valid = (e) => e && typeof e.blob === 'string' && /^https:\/\//.test(e.blob)
  && Number.isFinite(e.from) && Number.isFinite(e.to) && e.to > e.from;

// Merge new entries into the video's list (one read + one write per call).
export async function recordClipSources(ytId, entries, { kvGet = kvGetJson, kvSet = kvSetJson } = {}) {
  const add = (entries || []).filter(valid).map(e => ({
    blob: e.blob, from: Math.round(e.from * 1000) / 1000, to: Math.round(e.to * 1000) / 1000,
    fmt: String(e.fmt || ''), at: e.at || Date.now(),
  }));
  if (!ytId || !add.length) return 0;
  const cur = await kvGet(CLIP_SRC_KEY(ytId)).catch(() => null);
  const old = (Array.isArray(cur?.list) ? cur.list : []).filter(valid);
  const seen = new Set(add.map(e => e.blob));
  const list = [...add, ...old.filter(e => !seen.has(e.blob))]
    .sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, CLIP_SRC_MAX);
  await kvSet(CLIP_SRC_KEY(ytId), { list }, CLIP_SRC_TTL_SEC);
  return add.length;
}

// Stored copies whose range covers [start, start+len], best resolution first, then newest.
// Returns [{ blob, rel, fmt }] where rel is the clip start inside that file.
export function coveringClipSources(list, start, len) {
  const s = Number(start) || 0; const e = s + (Number(len) || 0);
  return (Array.isArray(list) ? list : []).filter(valid)
    .filter(x => x.from <= s + 0.05 && e <= x.to + 0.05)
    .sort((a, b) => (FMT_RANK(b.fmt) - FMT_RANK(a.fmt)) || ((b.at || 0) - (a.at || 0)))
    .map(x => ({ blob: x.blob, rel: Math.max(0, Math.round((s - x.from) * 1000) / 1000), fmt: x.fmt }));
}

// First covering copy that still exists in Blob, or null.
export async function findClipSource(ytId, start, len, { kvGet = kvGetJson, exists } = {}) {
  if (!ytId) return null;
  const cur = await kvGet(CLIP_SRC_KEY(ytId)).catch(() => null);
  for (const c of coveringClipSources(cur?.list, start, len).slice(0, 4)) {
    if (!exists || await exists(c.blob).catch(() => false)) return c;
  }
  return null;
}

// Before the per-clip HQ cuts download, drop the light slices no picked clip falls back to
// (and the run's full-length transcription audio). A 70-minute video keeps ~210 MB of 240p
// slices in /tmp, which left too little room for the 1080p/720p cuts (ENOSPC -> 480p clip).
export async function pruneSlicesForClips(sliced, starts, len, { extra = [], rm = (f) => fs.rm(f, { force: true }) } = {}) {
  if (!sliced?.plan?.slices?.length || !sliced.files?.size) return { removed: 0, kept: sliced?.files?.size || 0 };
  const keep = new Set();
  for (const s of starts) {
    const sl = sliceFor(sliced.plan.slices, Number(s) || 0, Number(len) || 30);
    if (sliced.files.has(sl.k)) keep.add(sl.k);
    else {
      // clipSource() would use another downloaded slice that fully covers the clip.
      const st = Number(s) || 0;
      const alt = sliced.plan.slices.find(x => sliced.files.has(x.k) && x.start <= st + 0.01 && st + (Number(len) || 30) <= x.end + 0.01);
      if (alt) keep.add(alt.k);
    }
  }
  let removed = 0;
  for (const [k, file] of [...sliced.files.entries()]) {
    if (keep.has(k)) continue;
    await rm(file).catch(() => {});
    sliced.files.delete(k);
    removed += 1;
  }
  for (const f of extra.filter(Boolean)) await rm(f).catch(() => {});
  return { removed, kept: sliced.files.size };
}
