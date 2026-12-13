'use client';
// Grid of caption templates, each with a live animated preview. Pro looks are labelled; free
// users still get the template's colors, size and position (the box/shadow/accent need Pro).
import { CAPTION_TEMPLATES, templateById } from '../../lib/captionTemplates';
import CaptionPreview, { useDemoClock } from './CaptionPreview';

export default function CaptionTemplatePicker({ value, onChange, isPro = false, compact = false, id = 'tpl' }) {
  const t = useDemoClock(true);
  const cur = templateById(value);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div role="radiogroup" aria-labelledby={id + '-t'} className={compact ? 'flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]' : 'grid grid-cols-3 gap-2 sm:grid-cols-4'}>
        {CAPTION_TEMPLATES.map(tp => {
          const on = tp.id === cur.id;
          return (
            <button key={tp.id} type="button" role="radio" aria-checked={on} data-testid={'tpl-' + tp.id} onClick={() => onChange(tp.id)} title={tp.tagline}
              className={'group relative flex shrink-0 flex-col overflow-hidden rounded-xl border text-left transition ' + (compact ? 'w-[104px] ' : '') + (on ? 'border-lime ring-2 ring-lime/40' : 'border-white/10 hover:border-white/30')}>
              <div className="relative aspect-[9/12] w-full overflow-hidden bg-[radial-gradient(circle_at_50%_30%,#2B2B3A,#0B0B10_70%)]">
                <div aria-hidden className="absolute left-1/2 top-[22%] h-[34%] w-[38%] -translate-x-1/2 rounded-full bg-[#3A3A4C]" />
                <div aria-hidden className="absolute bottom-0 left-1/2 h-[30%] w-[70%] -translate-x-1/2 rounded-t-[50%] bg-[#33334A]" />
                <CaptionPreview templateId={tp.id} demo time={t} scale={0.5} />
                {tp.pro && <span className="absolute right-1 top-1 rounded bg-black/75 px-1 text-[9px] font-bold text-lime">{isPro ? 'PRO ✓' : 'PRO'}</span>}
              </div>
              <span className={'truncate px-2 py-1.5 text-[11px] font-bold ' + (on ? 'bg-lime text-ink' : 'bg-[#16161E] text-fg')}>{tp.name}</span>
            </button>
          );
        })}
      </div>
      <p id={id + '-t'} className="text-xs leading-snug text-muted">
        <span className="font-semibold text-white">{cur.name}: </span>{cur.tagline}
        {cur.pro && !isPro ? ' The box/shadow/accent part of this look is Pro; free clips get its colors and size.' : ''}
      </p>
    </div>
  );
}
