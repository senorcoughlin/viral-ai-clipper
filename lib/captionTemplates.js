// Animated caption templates for the generator and the Clip Editor.
// Each template maps onto render options the server already validates:
//  - brand: { color, size, position, upper }  -> free for everyone (sanitizeBrand)
//  - pro:   { capStyle, accent, wordsPer }    -> Pro plan only (sanitizePro); free users get the brand part
//  - pack:  generation pack ('' | bold | podcast | gameplay) used when clips are first made
// preview: CSS used by the live preview tiles and the editor overlay (no server cost).

export const CAPTION_TEMPLATES = [
  {
    id: 'bold_pop', name: 'Bold Pop', tagline: 'Big yellow words that pop as they are said. Great for hype, tips and storytime.',
    pack: 'bold', brand: { color: 'yellow', size: 'l', position: 'bottom', upper: true }, pro: null,
    preview: { color: '#FFE600', active: '#FFFFFF', bg: 'transparent', stroke: '#000', weight: 900, upper: true, anim: 'pop', words: 2 },
  },
  {
    id: 'karaoke_gold', name: 'Karaoke Gold', tagline: 'White captions with every other line in gold, like a sing-along. Keeps eyes moving.',
    pack: '', brand: { color: 'white', size: 'l', position: 'bottom', upper: true }, pro: { accent: '#FFC83D', capStyle: 'outline' },
    preview: { color: '#FFFFFF', active: '#FFC83D', bg: 'transparent', stroke: '#000', weight: 900, upper: true, anim: 'karaoke', words: 3 },
  },
  {
    id: 'clean_minimal', name: 'Clean Minimal', tagline: 'Small, calm white text that stays out of the way. Best for interviews and podcasts.',
    pack: 'podcast', brand: { color: 'white', size: 's', position: 'bottom', upper: false }, pro: null,
    preview: { color: '#FFFFFF', active: '#FFFFFF', bg: 'transparent', stroke: 'rgba(0,0,0,.7)', weight: 600, upper: false, anim: 'fade', words: 4 },
  },
  {
    id: 'neon_box', name: 'Neon Box', tagline: 'Cyan words on a dark box. Easy to read on busy backgrounds.',
    pack: '', brand: { color: 'cyan', size: 'm', position: 'middle', upper: true }, pro: { capStyle: 'boxed' },
    preview: { color: '#3DE0FF', active: '#3DE0FF', bg: 'rgba(0,0,0,.72)', stroke: 'transparent', weight: 800, upper: true, anim: 'pop', words: 2 },
  },
  {
    id: 'one_word', name: 'One Word Punch', tagline: 'One huge word at a time, dead center. Fast and punchy.',
    pack: '', brand: { color: 'white', size: 'l', position: 'middle', upper: true }, pro: { wordsPer: 1, capStyle: 'shadow' },
    preview: { color: '#FFFFFF', active: '#FFFFFF', bg: 'transparent', stroke: '#000', weight: 900, upper: true, anim: 'punch', words: 1 },
  },
  {
    id: 'lime_hype', name: 'Lime Hype', tagline: 'Our signature lime green, big and mid-screen. Made for gaming and stream clips.',
    pack: 'gameplay', brand: { color: 'lime', size: 'l', position: 'middle', upper: true }, pro: null,
    preview: { color: '#C6FF3D', active: '#FFFFFF', bg: 'transparent', stroke: '#000', weight: 900, upper: true, anim: 'pop', words: 2 },
  },
  {
    id: 'pink_glow', name: 'Pink Glow', tagline: 'Hot pink with a soft shadow. Fun for lifestyle, beauty and vlogs.',
    pack: '', brand: { color: 'pink', size: 'm', position: 'bottom', upper: true }, pro: { capStyle: 'shadow', accent: '#FFFFFF' },
    preview: { color: '#FF4D9A', active: '#FFFFFF', bg: 'transparent', stroke: 'rgba(0,0,0,.6)', weight: 800, upper: true, anim: 'karaoke', words: 2 },
  },
  {
    id: 'classic', name: 'Classic', tagline: 'Clean white captions near the bottom. A safe pick for any video.',
    pack: '', brand: { color: 'white', size: 'm', position: 'bottom', upper: true }, pro: null,
    preview: { color: '#FFFFFF', active: '#FFFFFF', bg: 'transparent', stroke: '#000', weight: 800, upper: true, anim: 'pop', words: 3 },
  },
];

export const DEFAULT_TEMPLATE_ID = 'classic';

export function templateById(id) {
  return CAPTION_TEMPLATES.find(t => t.id === id) || CAPTION_TEMPLATES.find(t => t.id === DEFAULT_TEMPLATE_ID);
}

// True when the full look needs Pro (a box, shadow, accent color or one-word timing).
export const isProTemplate = (id) => !!templateById(id).pro;

// Options to send to /api/generate for a template (free: brand + pack only).
export function generationParams(id) {
  const t = templateById(id);
  return { pack: t.pack || '', brand: { ...t.brand } };
}

// Options to send to /api/rerender. Pro looks are only sent for Pro users so the
// server never answers 403 pro_required for a free user who picked a Pro template.
// overrides: { color, size, position, upper } from the editor's fine-tuning controls.
export function renderParams(id, { isPro = false, overrides = {} } = {}) {
  const t = templateById(id);
  const brand = { ...t.brand };
  for (const k of ['color', 'size', 'position']) if (overrides[k]) brand[k] = overrides[k];
  if (typeof overrides.upper === 'boolean') brand.upper = overrides.upper;
  const pro = isPro && t.pro ? { ...t.pro } : null;
  return { brand, pro, proLocked: !isPro && !!t.pro };
}

// Group timed words into the on-screen chunks a template shows (mirrors lib/render.js wordFilters).
export function chunkWords(words, perChunk = 3) {
  const out = [];
  let cur = null;
  for (const w of Array.isArray(words) ? words : []) {
    const text = String(w?.w || '').trim();
    if (!text || !Number.isFinite(Number(w.a)) || !Number.isFinite(Number(w.b))) continue;
    if (!cur) cur = { words: [{ ...w, w: text }], a: Number(w.a), b: Number(w.b) };
    else if (cur.words.length < perChunk && Number(w.a) - cur.b < 0.6 && !/[.!?,]$/.test(cur.words[cur.words.length - 1].w)) { cur.words.push({ ...w, w: text }); cur.b = Number(w.b); }
    else { out.push(cur); cur = { words: [{ ...w, w: text }], a: Number(w.a), b: Number(w.b) }; }
    if (/[.!?]$/.test(text)) { out.push(cur); cur = null; }
  }
  if (cur) out.push(cur);
  return out.map((c, i) => ({ ...c, b: Math.max(c.b, (out[i + 1]?.a ?? c.b + 0.4) - 0.02) }));
}

// The chunk (and active word index inside it) on screen at time t.
export function chunkAt(chunks, t) {
  const c = chunks.find(x => t >= x.a && t <= x.b);
  if (!c) return null;
  let wi = c.words.findIndex(w => t >= Number(w.a) && t <= Number(w.b));
  if (wi < 0) wi = c.words.reduce((k, w, i) => (Number(w.a) <= t ? i : k), 0);
  return { chunk: c, index: chunks.indexOf(c), activeWord: wi };
}
