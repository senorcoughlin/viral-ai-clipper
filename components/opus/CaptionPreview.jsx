'use client';
// Live, animated caption overlay for a template. Used by the template picker tiles (demo loop)
// and the Clip Editor preview (synced to the video's current time).
import { useEffect, useMemo, useState } from 'react';
import { templateById, chunkWords, chunkAt } from '../../lib/captionTemplates';

const DEMO = 'This is how you go viral fast with one clip'.split(' ').map((w, i) => ({ w, a: i * 0.42, b: i * 0.42 + 0.4 }));
const DEMO_LEN = DEMO[DEMO.length - 1].b + 0.6;
const COLOR = { white: '#FFFFFF', yellow: '#FFE600', lime: '#C6FF3D', cyan: '#3DE0FF', pink: '#FF4D9A', orange: '#FFB64D' };
const POS = { top: '16%', middle: '50%', bottom: '78%' };

export function useDemoClock(active = true) {
  const [t, setT] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t0 = performance.now();
    const id = setInterval(() => setT(((performance.now() - t0) / 1000) % DEMO_LEN), 90);
    return () => clearInterval(id);
  }, [active]);
  return t;
}

// overrides: { color, size, position, upper } from the editor's fine-tuning controls.
export default function CaptionPreview({ templateId, words, time = 0, overrides = {}, scale = 1, demo = false }) {
  const tpl = templateById(templateId);
  const p = tpl.preview;
  const src = demo || !Array.isArray(words) || words.length < 1 ? DEMO : words;
  const chunks = useMemo(() => chunkWords(src, p.words), [src, p.words]);
  const at = chunkAt(chunks, time);
  if (!at) return null;
  const color = COLOR[overrides.color] || overrides.color || p.color;
  const upper = typeof overrides.upper === 'boolean' ? overrides.upper : p.upper;
  const sizeK = { s: 0.78, m: 1, l: 1.22 }[overrides.size || tpl.brand.size] || 1;
  const top = POS[overrides.position || tpl.brand.position] || POS.bottom;
  const fs = Math.round(17 * scale * sizeK * (p.words === 1 ? 1.35 : 1));
  const anim = { pop: 'cap-pop', punch: 'cap-punch', fade: 'cap-fade', karaoke: 'cap-karaoke' }[p.anim] || 'cap-pop';
  const stroke = p.stroke && p.stroke !== 'transparent' ? '0 0 2px ' + p.stroke + ', 0 2px 0 ' + p.stroke + ', 2px 0 0 ' + p.stroke + ', -2px 0 0 ' + p.stroke + ', 0 -2px 0 ' + p.stroke : 'none';
  return (
    <div aria-hidden className="pointer-events-none absolute inset-x-[6%] z-20 flex justify-center" style={{ top, transform: 'translateY(-50%)' }}>
      <div key={at.index} className={anim + ' max-w-full text-center leading-[1.08]'} style={{ fontSize: fs, fontWeight: p.weight, background: p.bg, padding: p.bg !== 'transparent' ? '0.18em 0.45em' : 0, borderRadius: 8, textShadow: stroke, fontFamily: 'var(--font-display), system-ui, sans-serif', letterSpacing: '-.01em' }}>
        {at.chunk.words.map((w, i) => {
          const on = i === at.activeWord;
          const c = p.anim === 'karaoke' ? (on ? p.active : color) : (on && p.active !== color ? p.active : color);
          return <span key={i} className="cap-word" style={{ color: c, transform: on && p.anim !== 'fade' ? 'scale(1.08)' : 'none', marginRight: i < at.chunk.words.length - 1 ? '0.28em' : 0 }}>{upper ? String(w.w).toUpperCase() : w.w}</span>;
        })}
      </div>
    </div>
  );
}
