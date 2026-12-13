'use client';
// Multi-step processing view: Fetch -> Transcribe -> Find moments -> Render & caption.
const STEPS = [
  ['Getting your video', 'Downloading or reading the upload'],
  ['Listening', 'Turning speech into a word-by-word transcript'],
  ['Finding viral moments', 'Scoring hooks, pacing and payoff'],
  ['Rendering clips', 'Cropping, adding captions and your hook'],
];

export default function ProcessingSteps({ stage = 0, message = '', ready = 0, expected = 0 }) {
  const s = Math.max(0, Math.min(STEPS.length - 1, stage));
  const pct = Math.min(100, Math.round(((s + 0.5) / STEPS.length) * 100));
  return (
    <div data-testid="processing-steps" className="studio-panel flex flex-col gap-5 p-5 animate-fadeup">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span className="studio-label">Working on it</span>
          <span className="truncate text-[15px] font-semibold text-white" aria-live="polite">{message || STEPS[s][0] + '…'}</span>
        </div>
        <span className="font-mono text-2xl font-bold text-lime">{pct}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/[.07]"><i className="block h-full rounded-full bg-gradient-to-r from-lime to-[#3DE0FF] transition-[width] duration-700" style={{ width: pct + '%' }} /></div>
      <ol className="grid gap-2 sm:grid-cols-4">
        {STEPS.map(([t, d], i) => (
          <li key={t} className={'flex items-start gap-2.5 rounded-xl border p-3 ' + (i < s ? 'border-lime/30 bg-lime/[.05]' : i === s ? 'border-lime/60 bg-white/[.03]' : 'border-white/[.06]')}>
            <span className={'grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-bold ' + (i < s ? 'bg-lime text-ink' : i === s ? 'step-pulse bg-lime/20 text-lime' : 'bg-white/[.06] text-muted')}>{i < s ? '✓' : i + 1}</span>
            <span className="flex min-w-0 flex-col"><span className={'text-[13px] font-semibold ' + (i <= s ? 'text-white' : 'text-muted')}>{t}</span><span className="text-[11px] leading-snug text-muted">{d}</span></span>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted">{expected > 0 && ready > 0 ? ready + ' of ' + expected + ' clips ready · ' : ''}Long or live videos can take a few minutes. You can leave this page; your clips will be here when you come back.</p>
    </div>
  );
}
