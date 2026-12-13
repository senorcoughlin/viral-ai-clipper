'use client';
// Landing hero: a live animated caption inside the mock phone (own clock, so the page doesn't re-render).
import CaptionPreview, { useDemoClock } from './CaptionPreview';

export default function HeroCaptionDemo({ templateId = 'bold_pop' }) {
  const t = useDemoClock(true);
  return <CaptionPreview templateId={templateId} demo time={t} scale={1.25} />;
}

export function MiniBreakdown() {
  const parts = [['Hook', 96], ['Flow', 93], ['Engagement', 95], ['Trend', 92]];
  return (
    <ul className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1.5">
      {parts.map(([l, v]) => (
        <li key={l} className="flex flex-col gap-0.5">
          <span className="flex justify-between text-[10px] text-muted"><span>{l}</span><b className="font-mono text-white">{v}</b></span>
          <span className="h-1 overflow-hidden rounded-full bg-white/10"><i className="block h-full rounded-full bg-gradient-to-r from-lime to-[#3DE0FF]" style={{ width: v + '%' }} /></span>
        </li>
      ))}
    </ul>
  );
}
