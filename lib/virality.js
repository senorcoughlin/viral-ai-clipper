// Virality Score breakdown (Hook, Flow, Engagement, Trend) for a clip.
// The overall score comes from the AI scorer (clip.viralScore, 1-99). The four parts are
// worked out locally from the clip's own transcript, hook, timing and hashtags, then centered
// on the AI score so they always agree with it. No API calls, no cost.

const clamp = (n, lo = 0, hi = 99) => Math.max(lo, Math.min(hi, Math.round(n)));

const HOOK_OPENERS = /^(why|how|what|stop|never|nobody|everyone|this|here'?s|the (truth|secret|reason|problem)|i (spent|lost|made|quit|tried|bought)|you('re| are| need| won'?t| should)|if you|wait|imagine|did you)/i;
const WEAK_OPENERS = /^(so|um+|uh+|and|but|like|yeah|okay|ok|well|anyway)\b/i;
const EMOTION = /\b(crazy|insane|love|hate|scared|shocked|amazing|never|always|best|worst|secret|mistake|truth|money|free|million|thousand|dead|died|cried|laugh|wild|unbelievable|actually|literally|huge|problem|wrong|fail|win|lost)\b/gi;
const TREND_TOPICS = /\b(ai|chatgpt|tiktok|shorts|reels|viral|money|side hustle|crypto|bitcoin|stock|trump|elon|iphone|gaming|fortnite|minecraft|podcast|fitness|diet|dating|relationship|business|startup|creator|youtube|meme|challenge|hack|tips?)\b/gi;

export function clipText(clip) {
  if (Array.isArray(clip?.words) && clip.words.length) return clip.words.map(w => w.w).join(' ');
  return String(clip?.transcript || clip?.caption || '');
}

export function clipSeconds(clip) {
  const s = Number(clip?.startSec), e = Number(clip?.endSec);
  if (Number.isFinite(s) && Number.isFinite(e) && e > s) return e - s;
  const w = Array.isArray(clip?.words) ? clip.words : [];
  if (w.length) return Math.max(0, Number(w[w.length - 1].b) || 0);
  return Number(clip?.durationSec) || 0;
}

// Raw 0-100 signals from the clip's own content.
export function rawSignals(clip) {
  const text = clipText(clip).trim();
  const words = text.split(/\s+/).filter(Boolean);
  const first = words.slice(0, 12).join(' ');
  const hook = String(clip?.hook || '').trim();
  const secs = clipSeconds(clip);

  let hookS = 55;
  if (HOOK_OPENERS.test(first)) hookS += 22;
  if (/\?/.test(words.slice(0, 18).join(' '))) hookS += 10;
  if (/\d/.test(first)) hookS += 8;
  if (WEAK_OPENERS.test(first)) hookS -= 18;
  if (hook) hookS += 8;

  let flowS = 60;
  const wps = secs > 0 ? words.length / secs : 0;
  if (wps >= 2 && wps <= 3.6) flowS += 18; else if (wps > 0 && (wps < 1.2 || wps > 4.5)) flowS -= 14;
  if (/[.!?]\s*$/.test(text)) flowS += 10;
  if (secs >= 15 && secs <= 65) flowS += 8; else if (secs > 180) flowS -= 6;

  const emo = (text.match(EMOTION) || []).length;
  const you = (text.match(/\byou(r|'re)?\b/gi) || []).length;
  let engS = 50 + Math.min(28, emo * 4) + Math.min(14, you * 2);
  if (/!/.test(text)) engS += 4;

  const trendHits = new Set(((text + ' ' + String(clip?.hashtags || '') + ' ' + String(clip?.title || '')).match(TREND_TOPICS) || []).map(s => s.toLowerCase())).size;
  const tags = (String(clip?.hashtags || '').match(/#\w+/g) || []).length;
  let trendS = 52 + Math.min(30, trendHits * 7) + Math.min(10, tags * 2);
  if (secs > 0 && secs <= 60) trendS += 6;

  return { hook: clamp(hookS, 0, 100), flow: clamp(flowS, 0, 100), engagement: clamp(engS, 0, 100), trend: clamp(trendS, 0, 100), wps, secs, words: words.length };
}

// { total, parts: [{ key, label, score, note }], tier }
export function viralityBreakdown(clip) {
  const total = clamp(Number(clip?.viralScore ?? clip?.score) || 0, 0, 99);
  const r = rawSignals(clip);
  const keys = ['hook', 'flow', 'engagement', 'trend'];
  const mean = keys.reduce((s, k) => s + r[k], 0) / keys.length;
  const reasons = clip?.reasons || {};
  const notes = {
    hook: reasons.hook || (r.hook >= 70 ? 'Opens strong and gets to the point fast.' : 'The first seconds could grab attention faster.'),
    flow: reasons.pacing || (r.wps ? (r.wps + 0).toFixed(1) + ' words a second' + (r.flow >= 70 ? ', easy to follow.' : '.') : 'Pacing estimated from length.'),
    engagement: reasons.emotion || reasons.clarity || (r.engagement >= 70 ? 'Emotional, direct words keep people watching.' : 'Talk to the viewer ("you") and add more energy.'),
    trend: r.trend >= 70 ? 'Touches topics people are searching for right now.' : 'Add a trending angle or hashtags to widen reach.',
  };
  const label = { hook: 'Hook', flow: 'Flow', engagement: 'Engagement', trend: 'Trend' };
  const parts = keys.map(k => ({ key: k, label: label[k], score: total ? clamp(total + (r[k] - mean) * 0.6, 1, 99) : 0, note: String(notes[k]).slice(0, 110) }));
  return { total, parts, tier: tierOf(total) };
}

export function tierOf(score) {
  if (score >= 90) return { key: 'top', label: 'Top pick', color: '#C6FF3D' };
  if (score >= 80) return { key: 'strong', label: 'Strong', color: '#7C5CFF' };
  if (score >= 65) return { key: 'good', label: 'Good', color: '#FFB64D' };
  if (score > 0) return { key: 'weak', label: 'Needs a better hook', color: '#8A8AA0' };
  return { key: 'none', label: 'Not scored', color: '#5A5A6E' };
}

// Ranked copy of the clips (highest score first), stable for ties.
export function rankClips(clips) {
  return (clips || []).map((c, i) => ({ c, i })).sort((x, y) => (Number(y.c.viralScore) || 0) - (Number(x.c.viralScore) || 0) || x.i - y.i).map(x => x.c);
}

// Hashtags string -> clean array, and the text to copy for a post.
export function tagList(hashtags) {
  return [...new Set(String(hashtags || '').split(/[\s,]+/).map(t => t.trim()).filter(Boolean).map(t => (t.startsWith('#') ? t : '#' + t).replace(/[^#\w]/g, '')).filter(t => t.length > 1))].slice(0, 15);
}
export function postText(clip, title) {
  return [String(title || clip?.title || '').trim(), String(clip?.socialCaption || clip?.caption || '').trim(), tagList(clip?.hashtags).join(' ')].filter(Boolean).join('\n\n');
}
