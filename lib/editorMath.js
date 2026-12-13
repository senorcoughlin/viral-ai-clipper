// Clip Editor timeline math (pure, unit-tested).
// inSec/outSec are offsets inside the original clip (0 = clip start). Trimming only shortens
// the clip, so the re-render reuses the clip's own timed words without re-transcribing.

export const MIN_CLIP_SEC = 3;

export function clipLen(clip) {
  const s = Number(clip?.startSec) || 0;
  const e = Number(clip?.endSec);
  if (Number.isFinite(e) && e > s) return e - s;
  const w = Array.isArray(clip?.words) ? clip.words : [];
  return Math.max(MIN_CLIP_SEC, w.length ? Number(w[w.length - 1].b) || 30 : Number(clip?.durationSec) || 30);
}

// Absolute source window for a trim: { start, end, len } in source seconds.
export function trimWindow(clip, { inSec = 0, outSec } = {}) {
  const s0 = Number(clip?.startSec) || 0;
  const L = clipLen(clip);
  let a = Math.max(0, Math.min(L, Number(inSec) || 0));
  let b = Math.max(0, Math.min(L, Number.isFinite(Number(outSec)) ? Number(outSec) : L));
  if (b - a < MIN_CLIP_SEC) {
    const minLen = Math.min(MIN_CLIP_SEC, L);
    if (a + minLen <= L) b = a + minLen; else { b = L; a = Math.max(0, L - minLen); }
  }
  return { start: +(s0 + a).toFixed(3), end: +(s0 + b).toFixed(3), len: +(b - a).toFixed(3) };
}

// Clip-relative words moved onto a trimmed window [inSec, outSec] (output starts at 0).
export function clipWordsForWindow(words, inSec, outSec) {
  const a0 = Number(inSec) || 0, len = (Number(outSec) || 0) - a0;
  return (Array.isArray(words) ? words : [])
    .map(w => ({ w: w.w, a: +(Number(w.a) - a0).toFixed(2), b: +(Number(w.b) - a0).toFixed(2) }))
    .filter(w => w.a >= 0 && w.a < len)
    .map(w => ({ ...w, b: Math.min(w.b, +len.toFixed(2)) }));
}

// Cuts (clip-relative [a,b]) moved onto the trimmed window and clamped to it.
export function cutsForWindow(cuts, inSec, outSec) {
  const len = outSec - inSec;
  return (Array.isArray(cuts) ? cuts : [])
    .map(([a, b]) => [+(a - inSec).toFixed(3), +(b - inSec).toFixed(3)])
    .filter(([a, b]) => b > 0 && a < len)
    .map(([a, b]) => [Math.max(0, a), Math.min(len, b)]);
}

export const fmtTC = (secs) => {
  const t = Math.max(0, Number(secs) || 0);
  const m = Math.floor(t / 60), s = Math.floor(t % 60), d = Math.floor((t * 10) % 10);
  return m + ':' + String(s).padStart(2, '0') + '.' + d;
};
