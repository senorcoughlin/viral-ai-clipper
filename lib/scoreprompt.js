// Shared by the Groq and Gemini clip scorers: one prompt/JSON contract, one clean-up pass.

export function fmtTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// Merge short caption fragments into ~4s lines: [{ start, end, text }].
export function mergeLines(transcript) {
  const segs = transcript?.segments || [];
  const lines = [];
  let cur = null;
  for (const s of segs) {
    if (cur && s.start - cur.start < 4) { cur.text += ' ' + s.text; cur.end = s.end; }
    else { if (cur) lines.push(cur); cur = { ...s }; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// Split the transcript into windows of "[mm:ss] text" lines, each at most maxChars.
// Returns [{ text, lo, hi }] where lo/hi are the first/last second covered.
export function transcriptWindows(transcript, maxChars) {
  const wins = [];
  let cur = null;
  for (const l of mergeLines(transcript)) {
    const line = `[${fmtTime(l.start)}] ${l.text}\n`;
    if (cur && cur.text.length + line.length > maxChars) { wins.push(cur); cur = null; }
    if (!cur) cur = { text: '', lo: l.start, hi: l.end };
    cur.text += line.length > maxChars ? line.slice(0, maxChars) : line;
    cur.hi = l.end;
  }
  if (cur) wins.push(cur);
  return wins;
}

export function buildScorePrompt({ transcriptText, timed, count, length, videoUrl, format, style }) {
  return `You are a top short-form editor who has studied what gets replayed and shared on TikTok, Reels and Shorts.
From this ${timed ? 'timestamped ' : ''}transcript, pick the ${count} best self-contained moments of about ${length} seconds.

How to choose:
- The first 1-2 seconds must be a hook: a bold claim, a question, a number, a contradiction, or the middle of a story. Never start on "so", "um", "and", or a sentence that needs earlier context.
- Each clip must make sense with zero context and end on a complete thought, punchline, or payoff. Cut before the next topic starts.
- Prefer concrete, emotional, surprising, or contrarian moments over summaries and transitions.
- Score 1-99 for how likely this clip is to stop the scroll and get shared. Be honest: most moments are 60-80. Reserve 90+ for exceptional ones.
${timed ? `- startSec MUST be a second where a sentence begins, taken from the [mm:ss] markers (convert to seconds). Do not invent times outside the transcript range.` : ''}
Return ONLY valid JSON with ${count} clip${count === 1 ? '' : 's'}, ranked best first:
{"clips":[{"title":"short punchy title","hook":"on-screen hook, under 8 words","hooks":["hook a","hook b","hook c"],"caption":"post caption with a CTA","hashtags":"#tag1 #tag2 #tag3","bestTime":"Tue 7pm","score":72,"startSec":<number>,"endSec":<startSec + ${length}>,"reason":"one sentence on why this moment works","reasons":{"hook":"under 10 words on the opening","pacing":"under 10 words on pacing","clarity":"under 10 words on whether it makes sense without context","emotion":"under 10 words on the emotion or CTA payoff"}}]}
Clips must not overlap. startSec/endSec are seconds from the start of the video.
Video: ${videoUrl}
Format: ${format}
Style: ${style}
Transcript:
${transcriptText}`;
}

export function cleanReasons(r) {
  if (!r || typeof r !== 'object') return null;
  const out = {};
  for (const k of ['hook', 'pacing', 'clarity', 'emotion']) if (r[k]) out[k] = String(r[k]).replace(/\s+/g, ' ').trim().slice(0, 90);
  return Object.keys(out).length ? out : null;
}

export function normalizeScore(v) {
  let n = Number(v);
  if (n > 0 && n <= 10) n *= 10;
  return Math.min(99, Math.max(1, Math.round(n) || 60));
}

export function normalizeClips(clips) {
  return (clips || [])
    .filter(c => c && typeof c === 'object')
    .map(c => ({ ...c, reasons: cleanReasons(c.reasons), startSec: Math.max(0, Number(c.startSec) || 0), score: normalizeScore(c.score) }));
}
