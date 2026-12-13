'use client';
// Transcript synced to a video: the spoken word lights up, and tapping any word jumps there.
import { useEffect, useMemo, useRef, useState } from 'react';
import { toLines } from '../StudioTools';

const fmt = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');

export default function TranscriptViewer({ words, videoRef, maxHeight = 220, offset = 0 }) {
  const list = Array.isArray(words) ? words : [];
  const lines = useMemo(() => toLines(list), [list]);
  const [t, setT] = useState(0);
  const boxRef = useRef(null);
  useEffect(() => {
    const v = videoRef?.current; if (!v) return;
    const on = () => setT(v.currentTime + offset);
    v.addEventListener('timeupdate', on); v.addEventListener('seeked', on);
    return () => { v.removeEventListener('timeupdate', on); v.removeEventListener('seeked', on); };
  }, [videoRef, offset]);
  const active = list.findIndex(w => t >= Number(w.a) && t <= Number(w.b) + 0.05);
  useEffect(() => {
    if (active < 0) return;
    const el = boxRef.current?.querySelector('[data-w="' + active + '"]');
    const box = boxRef.current;
    if (el && box) { const top = el.offsetTop - box.offsetTop; if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 30) box.scrollTo({ top: Math.max(0, top - 40), behavior: 'smooth' }); }
  }, [active]);
  const seek = (s) => { const v = videoRef?.current; if (!v) return; try { v.currentTime = Math.max(0, s - offset); v.play?.().catch(() => {}); } catch {} };
  if (!list.length) return <p className="text-xs text-muted">No transcript for this clip.</p>;
  return (
    <div ref={boxRef} data-testid="transcript" className="flex flex-col gap-2 overflow-y-auto overscroll-contain pr-1 text-[14px] leading-relaxed" style={{ maxHeight }}>
      {lines.map((ln, li) => (
        <p key={li} className="flex gap-2.5">
          <button type="button" onClick={() => seek(Number(list[ln.idx[0]].a))} className="mt-0.5 shrink-0 font-mono text-[11px] text-muted hover:text-lime">{fmt(Number(list[ln.idx[0]].a))}</button>
          <span>{ln.idx.map(i => (
            <button key={i} type="button" data-w={i} onClick={() => seek(Number(list[i].a))} className={'rounded px-[1px] transition-colors ' + (i === active ? 'bg-lime text-ink' : Number(list[i].b) < t ? 'text-fg' : 'text-soft hover:text-white')}>{list[i].w}{' '}</button>
          ))}</span>
        </p>
      ))}
    </div>
  );
}
