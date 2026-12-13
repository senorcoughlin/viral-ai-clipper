'use client';
// OpusClip-style Clip Editor: full-screen dark workspace with a live 9:16 preview, animated
// caption templates, a caption text editor, layout & crop, branding (logo) and timeline trim.
// Exports through /api/rerender (RenderIO or local ffmpeg), the same pipeline as before.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import CaptionTemplatePicker from './CaptionTemplatePicker';
import CaptionPreview from './CaptionPreview';
import { CropPanel, CutPanel, applyCuts, useSkipCuts, useClipEdits } from '../StudioTools';
import { retime, loadBrand, BRAND_COLORS } from '../ClipEditor';
import { downloadHref, clipFileName } from '../ClipPlayer';
import { templateById, renderParams, DEFAULT_TEMPLATE_ID } from '../../lib/captionTemplates';
import { LAYOUTS, layoutBg, layoutFromBg } from '../../lib/layouts';
import { clipLen, trimWindow, clipWordsForWindow, cutsForWindow, fmtTC } from '../../lib/editorMath';

const TABS = [['captions', 'Captions'], ['text', 'Text'], ['layout', 'Layout'], ['brand', 'Branding'], ['trim', 'Trim']];
const DEFAULT_MARKS = { logo: { on: false, pos: 'tl', size: 'm', opacity: 90 }, wm: { on: true, pos: 'br', size: 's', opacity: 60 } };

function Seg({ value, onChange, options, label }) {
  return (
    <div className="flex flex-col gap-1.5">
      {label && <span className="studio-label">{label}</span>}
      <div className="flex flex-wrap gap-1.5">
        {options.map(([v, l]) => <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onChange(v)} className={'studio-pill capitalize ' + (value === v ? 'studio-pill-on' : '')}>{l}</button>)}
      </div>
    </div>
  );
}

function LayoutIcon({ id }) {
  const box = 'absolute rounded-[3px] bg-lime/80';
  return (
    <span aria-hidden className="relative block h-14 w-8 overflow-hidden rounded-md border border-white/20 bg-[#0B0B10]">
      {id === 'fill' && <i className={box + ' inset-0.5'} />}
      {id === 'fit' && <><i className="absolute inset-0 bg-lime/20 blur-[2px]" /><i className={box + ' inset-x-0.5 top-[35%] h-[30%]'} /></>}
      {id === 'fit_black' && <i className={box + ' inset-x-0.5 top-[35%] h-[30%]'} />}
      {id === 'split' && <><i className={box + ' inset-x-0.5 top-0.5 h-[46%]'} /><i className="absolute inset-x-0.5 bottom-0.5 h-[46%] rounded-[3px] bg-[#3DE0FF]/80" /></>}
    </span>
  );
}

export default function StudioEditor({ clip, isPro = false, onUpgrade, onClose, onRendered }) {
  const words = useMemo(() => (Array.isArray(clip.words) ? clip.words : []), [clip.words]);
  const L = clipLen(clip);
  const s0 = Number(clip.startSec) || 0;
  const vertical = (clip.format || 'shorts_9_16') === 'shorts_9_16';
  const baseUrl = clip.origVideoUrl || clip.videoUrl || '';
  const [tab, setTab] = useState('captions');
  const [templateId, setTemplateId] = useState(clip.captionTemplate || DEFAULT_TEMPLATE_ID);
  const [captionsOn, setCaptionsOn] = useState(clip.captionsOff ? false : true);
  const [overrides, setOverrides] = useState({});
  const [text, setText] = useState(words.length ? words.map(w => w.w).join(' ') : String(clip.caption || ''));
  const [hook, setHook] = useState(clip.hook || '');
  const [layout, setLayout] = useState(layoutFromBg(clip.bg));
  const [zoom, setZoom] = useState('');
  const [trim, setTrim] = useState({ inSec: 0, outSec: L });
  const [marks, setMarks] = useState(DEFAULT_MARKS);
  const [logo, setLogo] = useState({ logoUrl: '', customLogo: false, preview: '' });
  const { userCrop, setUserCrop, cutSet, setCutSet, cuts } = useClipEdits(clip, words);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [finalUrl, setFinalUrl] = useState('');
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const videoRef = useRef(null);
  const tpl = templateById(templateId);
  const rp = renderParams(templateId, { isPro, overrides });

  // Brand kit: logo + watermark marks saved by the old editor or this one.
  useEffect(() => {
    const apply = (b) => {
      if (!b || typeof b !== 'object') return;
      setMarks(m => ({ logo: { ...m.logo, ...(b.logo || {}) }, wm: { ...m.wm, ...(b.wm || {}) } }));
      if (b.logoUrl) setLogo(l => ({ ...l, logoUrl: b.logoUrl, customLogo: !!b.customLogo }));
      if (b.template && !clip.captionTemplate) setTemplateId(b.template);
    };
    apply(loadBrand());
    try { const lp = localStorage.getItem('viral_logo_preview'); if (lp) setLogo(l => ({ ...l, preview: lp })); } catch {}
    fetch('/api/brand').then(r => r.json()).then(d => apply(d?.brand)).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Smooth caption sync while playing; keep playback inside the trim window.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v) {
        let ct = v.currentTime;
        if (ct > trim.outSec - 0.03 || ct < trim.inSec - 0.25) { try { v.currentTime = trim.inSec; } catch {} ct = trim.inSec; }
        setT(ct);
      }
      raf = requestAnimationFrame(tick);
    };
    if (playing) raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, trim.inSec, trim.outSec]);
  useSkipCuts(videoRef, cuts, true);

  // Lock the page behind the editor; Esc closes.
  useEffect(() => {
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const onKey = e => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [onClose]);
  useEffect(() => {
    if (busy !== 'render') return;
    const t0 = Date.now(); setElapsed(0);
    const id = setInterval(() => setElapsed(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [busy]);

  const timed = useMemo(() => retime(words, text), [words, text]);
  const previewWords = useMemo(() => {
    if (timed.length) return timed;
    const ws = text.split(/\s+/).filter(Boolean).slice(0, 60);
    const step = ws.length ? L / ws.length : 1;
    return ws.map((w, i) => ({ w, a: i * step, b: (i + 1) * step - 0.02 }));
  }, [timed, text, L]);

  const togglePlay = () => { const v = videoRef.current; if (!v) return; if (v.paused) { v.play().then(() => setPlaying(true)).catch(() => {}); } else { v.pause(); setPlaying(false); } };
  const seek = useCallback((s) => { const v = videoRef.current; if (!v) return; try { v.currentTime = Math.max(0, s); setT(Math.max(0, s)); } catch {} }, []);
  const setOv = (p) => setOverrides(o => ({ ...o, ...p }));
  const pickTemplate = (id) => { setTemplateId(id); setOverrides({}); };

  const uploadLogo = async (file) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setMsg({ kind: 'error', text: 'Logo must be under 5 MB.' }); return; }
    setBusy('logo'); setMsg({ kind: 'info', text: 'Uploading your logo…' });
    try {
      const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
      const { upload } = await import('@vercel/blob/client');
      const ext = (file.name.match(/\.(png|jpe?g|webp)$/i) || ['.png'])[0].toLowerCase();
      const blob = await upload('logos/logo' + ext, file, { access: 'private', handleUploadUrl: '/api/upload' });
      try { localStorage.setItem('viral_logo_preview', dataUrl.length < 1500000 ? dataUrl : ''); } catch {}
      setLogo({ logoUrl: blob.url, customLogo: true, preview: dataUrl });
      setMarks(m => ({ ...m, logo: { ...m.logo, on: true } }));
      setMsg({ kind: 'ok', text: 'Logo ready. Tap Save brand kit to reuse it on every clip.' });
    } catch (e) { setMsg({ kind: 'error', text: e.message || 'Logo upload failed' }); } finally { setBusy(''); }
  };
  const brandPayload = () => ({ ...rp.brand, logo: marks.logo, wm: marks.wm, ...(logo.logoUrl ? { logoUrl: logo.logoUrl, customLogo: !!logo.customLogo } : {}) });
  const saveBrand = async () => {
    const b = { ...brandPayload(), template: templateId };
    try { localStorage.setItem('viral_brand', JSON.stringify(b)); } catch {}
    const r = await fetch('/api/brand', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ brand: b }) }).catch(() => null);
    setMsg({ kind: 'ok', text: r?.ok ? 'Brand kit saved to your account.' : 'Brand kit saved on this device.' });
  };

  const exportClip = async () => {
    if (!clip.source) { setMsg({ kind: 'error', text: 'This clip has no source video saved, so it can\u2019t be re-rendered. Generate it again from the original link.' }); return; }
    const win = trimWindow(clip, trim);
    const inS = +(win.start - s0).toFixed(3), outS = +(win.end - s0).toFixed(3);
    const cutsT = cutsForWindow(cuts, inS, outS);
    const windowed = clipWordsForWindow(timed, inS, outS);
    const wordsOut = captionsOn && words.length ? applyCuts(windowed, cutsT) : [];
    const pro = rp.pro;
    setBusy('render'); setFinalUrl(''); setMsg({ kind: 'info', text: 'Rendering your clip in 1080p… usually 30–90 seconds. Keep this screen open.' });
    try {
      const res = await fetch('/api/rerender', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        source: clip.source, startSec: win.start, endSec: win.end, format: clip.format, style: clip.style, crop: clip.crop,
        caption: captionsOn && !words.length ? text.trim().slice(0, 80) : '', words: wordsOut,
        userCrop: userCrop ? { x: userCrop.x, y: userCrop.y, w: userCrop.w, h: userCrop.h } : null, cuts: cutsT,
        brand: brandPayload(), hook: hook.trim(), bg: layoutBg(layout, vertical), zoom, ...(pro ? { pro } : {}),
      }) });
      const d = await res.json().catch(() => ({ success: false, message: 'Server error (' + res.status + '). Try again.' }));
      if (d.code === 'pro_required') onUpgrade?.();
      if (!d.success || !d.videoUrl) throw new Error(d.message || 'Export failed (' + res.status + '). Try again.');
      const trimmed = inS > 0.05 || outS < L - 0.05;
      const patch = { videoUrl: d.videoUrl, hook: hook.trim(), captionTemplate: templateId, captionsOff: !captionsOn, bg: layoutBg(layout, vertical), brand: brandPayload(), userCrop, editedAt: Date.now(),
        ...(trimmed ? { startSec: win.start, endSec: win.end, words: windowed, cuts: cutsT, origVideoUrl: d.videoUrl } : { words: timed.length ? timed : clip.words, cuts, origVideoUrl: clip.origVideoUrl || clip.videoUrl }) };
      if (trimmed) { try { localStorage.removeItem('viral_edit_' + (clip.id || (clip.title + '_' + clip.startSec))); } catch {} }
      const saved = await onRendered?.(d.videoUrl, patch);
      setFinalUrl(d.videoUrl);
      setMsg({ kind: 'ok', text: saved === false ? 'Done! Download it now (we couldn\u2019t save it to your library).' : 'Done! Your edited clip is saved. Download it below.' });
    } catch (e) {
      setMsg({ kind: 'error', text: e?.message === 'Failed to fetch' ? 'Lost connection while rendering. Check your signal and try again.' : (e.message || 'Export failed. Try again.') });
    } finally { setBusy(''); }
  };
  const fileName = () => clipFileName(clip.title, 1).replace(/\.mp4$/, '-edited.mp4');
  const shareFinal = async () => {
    try {
      const blob = await (await fetch(downloadHref(finalUrl, fileName()))).blob();
      const file = new File([blob], fileName(), { type: 'video/mp4' });
      if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: clip.title || 'My clip' }); return; }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { if (e?.name !== 'AbortError') setMsg({ kind: 'error', text: 'Could not share the file. Use Download instead.' }); }
  };

  const mark = (k) => marks[k];
  const setMark = (k, p) => setMarks(m => ({ ...m, [k]: { ...m[k], ...p } }));
  const corner = (pos) => (pos[0] === 't' ? 'top-[3%] ' : 'bottom-[9%] ') + (pos[1] === 'l' ? 'left-[4%]' : 'right-[4%]');
  const fitCls = layout === 'fit' || layout === 'fit_black' ? 'object-contain' : 'object-cover';
  const pctOf = (s) => (L ? (s / L) * 100 : 0);

  const panel = (
    <div className="flex flex-col gap-5 pb-6">
      {tab === 'captions' && <>
        <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[.03] px-3 py-3">
          <span className="flex flex-col"><span className="text-[15px] font-semibold text-white">Animated captions</span><span className="text-xs text-muted">Words pop up as they&apos;re spoken. Most people watch on mute.</span></span>
          <input type="checkbox" className="h-5 w-5 accent-lime" checked={captionsOn} onChange={e => setCaptionsOn(e.target.checked)} />
        </label>
        {captionsOn && <>
          <div className="flex flex-col gap-2"><span className="studio-label">Template</span><CaptionTemplatePicker id="ed-tpl" value={templateId} onChange={pickTemplate} isPro={isPro} /></div>
          {rp.proLocked && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-lime/40 bg-lime/[.06] px-3 py-2.5 text-xs text-soft">
              <span>Free export uses this template&apos;s colors and size. The full look ({Object.keys(tpl.pro).join(', ')}) is Pro.</span>
              <button type="button" onClick={onUpgrade} className="shrink-0 font-bold text-lime">Go Pro</button>
            </div>
          )}
          <div className="flex flex-col gap-3 rounded-xl border border-white/[.07] p-3">
            <span className="studio-label">Fine-tune</span>
            <div className="flex flex-wrap gap-2">
              {Object.entries(BRAND_COLORS).map(([k, c]) => (
                <button key={k} type="button" aria-label={k} aria-pressed={(overrides.color || tpl.brand.color) === k} onClick={() => setOv({ color: k })} className={'h-9 w-9 rounded-full border-2 ' + ((overrides.color || tpl.brand.color) === k ? 'border-lime ring-2 ring-lime/40' : 'border-white/15')} style={{ background: c }} />
              ))}
            </div>
            <Seg label="Size" value={overrides.size || tpl.brand.size} onChange={v => setOv({ size: v })} options={[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']]} />
            <Seg label="Position" value={overrides.position || tpl.brand.position} onChange={v => setOv({ position: v })} options={[['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]} />
            <Seg label="Letters" value={typeof overrides.upper === 'boolean' ? overrides.upper : tpl.brand.upper} onChange={v => setOv({ upper: v })} options={[[true, 'UPPERCASE'], [false, 'Normal']]} />
          </div>
        </>}
      </>}

      {tab === 'text' && <>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="ed-hook" className="studio-label">Hook (title at the top)</label>
          <input id="ed-hook" value={hook} maxLength={60} onChange={e => setHook(e.target.value)} placeholder="e.g. Nobody talks about this…" className="studio-input" />
          <span className="text-xs text-muted">A short line pinned at the top for the first seconds. Leave empty for none. {hook.length}/60</span>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="ed-text" className="studio-label">Caption words</label>
          <textarea id="ed-text" data-testid="editor-text" value={text} onChange={e => setText(e.target.value)} rows={8} className="studio-input min-h-[180px] resize-y leading-relaxed" placeholder="Your captions" />
          <span className="text-xs text-muted">Fix any word here. Timing stays matched to the speech.</span>
        </div>
        {words.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <span className="studio-label">Remove words or pauses</span>
            <span className="text-xs text-muted">Tap words to cut them out of the clip. Tap again to keep them.</span>
            <CutPanel words={words} cutSet={cutSet} onChange={setCutSet} onSeek={seek} />
          </div>
        )}
      </>}

      {tab === 'layout' && <>
        {!vertical && <p className="rounded-xl border border-white/10 p-3 text-xs text-muted">Layouts change vertical (9:16) clips. This clip is {clip.format === 'square_1_1' ? 'square' : 'wide'}.</p>}
        <div className="grid grid-cols-2 gap-2">
          {LAYOUTS.map(l => (
            <button key={l.id} type="button" aria-pressed={layout === l.id} disabled={!vertical} data-testid={'layout-' + l.id} onClick={() => setLayout(l.id)} className={'flex items-start gap-3 rounded-xl border p-3 text-left transition disabled:opacity-40 ' + (layout === l.id ? 'border-lime bg-lime/[.06]' : 'border-white/10 hover:border-white/25')}>
              <LayoutIcon id={l.id} />
              <span className="flex min-w-0 flex-col gap-0.5"><span className={'text-sm font-bold ' + (layout === l.id ? 'text-lime' : 'text-white')}>{l.name}</span><span className="text-[11px] leading-snug text-muted">{l.hint}</span></span>
            </button>
          ))}
        </div>
        <Seg label="Zoom" value={zoom} onChange={setZoom} options={[['', 'None'], ['punch', 'Punch in 15%'], ['tight', 'Tight 30%']]} />
        {vertical && baseUrl && (
          <div className="flex flex-col gap-1.5">
            <span className="studio-label">Manual crop · remove the other speaker</span>
            <span className="text-xs text-muted">Drag the box around the person you want to keep. Everything outside it is cut away.</span>
            <CropPanel videoUrl={baseUrl} vertical={vertical} value={userCrop} onChange={setUserCrop} />
          </div>
        )}
      </>}

      {tab === 'brand' && <>
        <div className="flex flex-col gap-2 rounded-xl border border-white/[.07] p-3">
          <div className="flex items-center justify-between gap-3">
            <span className="flex flex-col"><span className="text-[15px] font-semibold text-white">Your logo</span><span className="text-xs text-muted">PNG with a clear background looks best.</span></span>
            <input type="checkbox" aria-label="Show logo" className="h-5 w-5 accent-lime" checked={!!mark('logo').on} onChange={e => setMark('logo', { on: e.target.checked })} />
          </div>
          <div className="flex items-center gap-3">
            {logo.preview ? <img src={logo.preview} alt="Your logo" className="h-12 w-12 rounded-lg border border-white/10 bg-black object-contain" /> : <span className="grid h-12 w-12 place-items-center rounded-lg border border-dashed border-white/20 text-[10px] text-muted">LOGO</span>}
            <label className="studio-btn cursor-pointer">{busy === 'logo' ? 'Uploading…' : (logo.customLogo ? 'Change logo' : 'Upload logo')}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" disabled={!!busy} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; uploadLogo(f); }} />
            </label>
          </div>
          {mark('logo').on && <>
            <Seg label="Position" value={mark('logo').pos} onChange={v => setMark('logo', { pos: v })} options={[['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']]} />
            <Seg label="Size" value={mark('logo').size} onChange={v => setMark('logo', { size: v })} options={[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']]} />
            <label className="flex flex-col gap-1.5"><span className="studio-label">Opacity · {mark('logo').opacity}%</span>
              <input type="range" min={40} max={100} value={mark('logo').opacity} onChange={e => setMark('logo', { opacity: Number(e.target.value) })} className="w-full accent-lime" /></label>
          </>}
        </div>
        <p className="text-xs text-muted">{isPro ? 'Pro: no Viral AI Clipper watermark on your exports.' : 'Free exports keep a small viralaiclipper.com watermark. Pro removes it.'}</p>
        <button type="button" onClick={saveBrand} className="studio-btn">Save brand kit (logo + caption template)</button>
      </>}

      {tab === 'trim' && <>
        <div className="flex flex-col gap-2">
          <span className="studio-label">Start and end</span>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <button type="button" onClick={() => setTrim(x => ({ ...x, inSec: Math.min(t, x.outSec - 3) }))} className="studio-btn">Set start at playhead</button>
            <button type="button" onClick={() => setTrim(x => ({ ...x, outSec: Math.max(t, x.inSec + 3) }))} className="studio-btn">Set end at playhead</button>
          </div>
          <p className="text-xs text-muted">Or drag the green handles on the timeline. New length: <b className="text-white">{fmtTC(trim.outSec - trim.inSec)}</b> of {fmtTC(L)}.</p>
          <button type="button" onClick={() => setTrim({ inSec: 0, outSec: L })} className="self-start text-xs font-semibold text-lime">Reset trim</button>
        </div>
      </>}
    </div>
  );

  const timeline = (
    <div className="flex flex-col gap-1.5" data-testid="editor-timeline">
      <div className="flex items-center justify-between font-mono text-[11px] text-muted"><span>{fmtTC(t)}</span><span>{fmtTC(trim.inSec)} → {fmtTC(trim.outSec)}</span><span>{fmtTC(L)}</span></div>
      <div className="relative h-10 select-none rounded-lg bg-[#0B0B10]">
        <div aria-hidden className="absolute inset-y-2 left-0 right-0 flex items-center">
          {previewWords.slice(0, 400).map((w, i) => <i key={i} className="absolute h-3 w-[2px] rounded bg-white/25" style={{ left: pctOf(w.a) + '%' }} />)}
        </div>
        <div aria-hidden className="absolute inset-y-0 rounded-lg border-2 border-lime bg-lime/10" style={{ left: pctOf(trim.inSec) + '%', right: (100 - pctOf(trim.outSec)) + '%' }} />
        <i aria-hidden className="absolute inset-y-0 w-[2px] bg-white" style={{ left: pctOf(t) + '%' }} />
        <input type="range" aria-label="Trim start" min={0} max={L} step={0.1} value={trim.inSec} onChange={e => { const v = Math.min(Number(e.target.value), trim.outSec - 3); setTrim(x => ({ ...x, inSec: Math.max(0, v) })); seek(Math.max(0, v)); }} className="range-thumb absolute inset-0 h-10 w-full" />
        <input type="range" aria-label="Trim end" min={0} max={L} step={0.1} value={trim.outSec} onChange={e => { const v = Math.max(Number(e.target.value), trim.inSec + 3); setTrim(x => ({ ...x, outSec: Math.min(L, v) })); seek(Math.max(0, Math.min(L, v) - 1)); }} className="range-thumb absolute inset-0 h-10 w-full" />
      </div>
    </div>
  );

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby="studio-editor-title" data-testid="studio-editor" className="fixed inset-0 z-[100] flex h-[100dvh] w-full flex-col bg-[#09090C] text-fg">
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-white/[.07] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <button type="button" onClick={onClose} aria-label="Close editor" className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-white/10 text-lg">✕</button>
          <div className="flex min-w-0 flex-col">
            <h2 id="studio-editor-title" className="truncate text-sm font-bold text-white">{clip.title || 'Edit clip'}</h2>
            <span className="text-[11px] text-muted">Clip Editor · {vertical ? '9:16' : clip.format === 'square_1_1' ? '1:1' : '16:9'} · 1080p</span>
          </div>
        </div>
        <button type="button" data-testid="editor-export" onClick={exportClip} disabled={!!busy} className="btn-lime h-10 shrink-0 px-4 text-sm font-extrabold">{busy === 'render' ? 'Rendering ' + elapsed + 's…' : 'Export'}</button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[1fr_440px]">
        <section className="flex shrink-0 flex-col gap-3 border-b border-white/[.07] p-3 lg:min-h-0 lg:border-b-0 lg:border-r lg:p-6">
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <div className={'relative overflow-hidden rounded-2xl bg-black shadow-card ' + (vertical ? 'aspect-[9/16] h-[34dvh] lg:h-[min(68vh,760px)]' : clip.format === 'square_1_1' ? 'aspect-square h-[30dvh] lg:h-[min(60vh,640px)]' : 'aspect-video w-full max-w-[880px]')}>
              {baseUrl ? (
                <video ref={videoRef} src={baseUrl} playsInline preload="metadata" onClick={togglePlay} onPause={() => setPlaying(false)} onPlay={() => setPlaying(true)} onTimeUpdate={e => { if (!playing) setT(e.currentTarget.currentTime); }}
                  className={'h-full w-full ' + fitCls} style={userCrop && vertical ? { clipPath: 'inset(' + userCrop.y * 100 + '% ' + (1 - userCrop.x - userCrop.w) * 100 + '% ' + (1 - userCrop.y - userCrop.h) * 100 + '% ' + userCrop.x * 100 + '%)' } : undefined} />
              ) : <div className="grid h-full place-items-center text-xs text-muted">No preview</div>}
              {hook.trim() && <div className="pointer-events-none absolute inset-x-[6%] top-[6%] z-20 rounded-md bg-black/60 px-2 py-1 text-center text-[13px] font-bold text-white">{hook}</div>}
              {captionsOn && <CaptionPreview templateId={templateId} words={previewWords} time={t} overrides={overrides} scale={vertical ? 1 : 1.3} />}
              {mark('logo').on && <img alt="" data-testid="editor-logo" src={logo.customLogo && logo.preview ? logo.preview : '/brand/logo.png'} className={'pointer-events-none absolute z-20 ' + corner(mark('logo').pos)} style={{ height: { s: 18, m: 26, l: 36 }[mark('logo').size] || 26, opacity: mark('logo').opacity / 100 }} />}
              {layout !== 'fill' && <span className="studio-badge absolute bottom-2 left-2 z-30">{LAYOUTS.find(l => l.id === layout)?.name} · applied on export</span>}
              {!playing && baseUrl && <button type="button" onClick={togglePlay} aria-label="Play" className="absolute left-1/2 top-1/2 z-30 grid h-14 w-14 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-2xl text-white backdrop-blur">▶</button>}
            </div>
          </div>
          <div className="mx-auto w-full max-w-[880px]">{timeline}</div>
        </section>
        <aside className="flex min-h-0 flex-1 flex-col">
          <nav role="tablist" aria-label="Editor tools" className="flex shrink-0 gap-1.5 overflow-x-auto border-b border-white/[.07] px-3 py-2.5 [scrollbar-width:none]">
            {TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} data-testid={'tab-' + k} onClick={() => setTab(k)} className={'studio-pill ' + (tab === k ? 'studio-pill-on' : '')}>{l}</button>)}
          </nav>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pt-4 sm:px-4">
            {msg && <p role={msg.kind === 'error' ? 'alert' : 'status'} className={'mb-4 rounded-xl border px-3 py-2.5 text-sm ' + (msg.kind === 'error' ? 'border-hot/60 bg-hot/10 text-[#FFB3C0]' : msg.kind === 'ok' ? 'border-lime/50 bg-lime/[.07] text-lime' : 'border-white/10 text-soft')}>{msg.text}</p>}
            {finalUrl && (
              <div className="mb-4 flex flex-col gap-2 rounded-xl border border-lime/40 p-3">
                <span className="text-sm font-bold text-white">Your edited clip is ready</span>
                <video src={finalUrl} controls playsInline className="mx-auto max-h-[40vh] rounded-lg bg-black" />
                <div className="grid grid-cols-2 gap-2">
                  <a href={downloadHref(finalUrl, fileName())} download={fileName()} className="btn-lime h-11 text-sm">Download</a>
                  <button type="button" onClick={shareFinal} className="studio-btn h-11">Share / Save</button>
                </div>
              </div>
            )}
            {panel}
          </div>
        </aside>
      </div>
    </div>,
    document.body,
  );
}
