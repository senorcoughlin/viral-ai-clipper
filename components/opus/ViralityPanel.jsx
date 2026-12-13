'use client';
// Virality Score (0-99) with a Hook / Flow / Engagement / Trend breakdown.
import { useMemo, useState } from 'react';
import { viralityBreakdown } from '../../lib/virality';

export function ScoreBadge({ score, size = 'md' }) {
  const s = Math.max(0, Math.min(99, Math.round(Number(score) || 0)));
  const big = size === 'lg';
  return (
    <div className={'flex items-baseline gap-0.5 font-display font-extrabold leading-none ' + (big ? 'text-[40px]' : 'text-2xl')} aria-label={'Virality score ' + s + ' out of 99'}>
      <span className="bg-gradient-to-br from-lime via-[#E2FF8A] to-[#3DE0FF] bg-clip-text text-transparent">{s || '–'}</span>
      <span className={'font-body font-semibold text-muted ' + (big ? 'text-sm' : 'text-[11px]')}>/99</span>
    </div>
  );
}

export default function ViralityPanel({ clip, compact = false }) {
  const b = useMemo(() => viralityBreakdown(clip), [clip]);
  const [open, setOpen] = useState(!compact);
  return (
    <div data-testid="virality-panel" className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ScoreBadge score={b.total} size="lg" />
          <div className="flex flex-col">
            <span className="studio-label">Virality score</span>
            <span className="text-sm font-bold" style={{ color: b.tier.color }}>{b.tier.label}</span>
          </div>
        </div>
        {compact && b.total > 0 && <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="text-xs font-semibold text-lime">{open ? 'Hide why' : 'Why this score?'}</button>}
      </div>
      {open && b.total > 0 && (
        <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          {b.parts.map(p => (
            <li key={p.key} className="flex min-w-0 flex-col gap-1" title={p.note}>
              <div className="flex items-center justify-between text-[12px]"><span className="font-semibold text-soft">{p.label}</span><span className="font-mono font-bold text-white">{p.score}</span></div>
              <div className="h-1.5 overflow-hidden rounded-full bg-white/[.07]"><i className="block h-full rounded-full bg-gradient-to-r from-lime to-[#3DE0FF] transition-[width] duration-700" style={{ width: p.score + '%' }} /></div>
              <span className="line-clamp-2 text-[11px] leading-snug text-muted">{p.note}</span>
            </li>
          ))}
        </ul>
      )}
      {b.total === 0 && <p className="text-xs text-muted">This clip wasn&apos;t scored (no speech found). It can still be posted.</p>}
    </div>
  );
}
