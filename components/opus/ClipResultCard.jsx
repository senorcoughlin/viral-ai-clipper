'use client';
// OpusClip-style result card: 9:16 player, Virality Score with breakdown, editable AI title,
// caption + hashtags, synced transcript, badges and one-tap Download / Open in Editor / Copy.
// The previous card (publishing, monetization checks, Pro tools) stays available under "More tools".
import { useEffect, useMemo, useRef, useState } from 'react';
import ViralityPanel from './ViralityPanel';
import TranscriptViewer from './TranscriptViewer';
import StudioEditor from './StudioEditor';
import { downloadHref, clipFileName } from '../ClipPlayer';
import { persistClipEdit } from '../clipStore';
import { tagList, postText, clipSeconds } from '../../lib/virality';
import { layoutFromBg, layoutById } from '../../lib/layouts';
import { templateById } from '../../lib/captionTemplates';

const ASPECT = { shorts_9_16: ['9:16', 'aspect-[9/16]'], square_1_1: ['1:1', 'aspect-square'], landscape_16_9: ['16:9', 'aspect-video'] };
const fmtDur = (s) => { const t = Math.round(Number(s) || 0); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'); };

export default function ClipResultCard({ clip, index = 0, rank, isPro = false, onUpgrade, renderLegacy, selected, onSelect }) {
  const [videoUrl, setVideoUrl] = useState(clip.videoUrl || '');
  const [title, setTitle] = useState(clip.title || 'Untitled clip');
  const [caption, setCaption] = useState(clip.socialCaption || clip.caption || '');
  const [copied, setCopied] = useState('');
  const [tab, setTab] = useState('transcript');
  const [editorOpen, setEditorOpen] = useState(false);
  const [legacyOpen, setLegacyOpen] = useState(false);
  const [, force] = useState(0);
  const videoRef = useRef(null);
  const rootRef = useRef(null);
  useEffect(() => { setVideoUrl(clip.videoUrl || ''); }, [clip.videoUrl]);
  // The monetization panel asks a clip to open its tools: expand them, then pass the request on.
  useEffect(() => {
    if (!renderLegacy) return;
    const onOpen = (e) => {
      if (e.detail?.id !== clip.id || legacyOpen) return;
      setLegacyOpen(true);
      setTimeout(() => window.dispatchEvent(new CustomEvent('vac:clip-open', { detail: e.detail })), 120);
    };
    window.addEventListener('vac:clip-open', onOpen);
    return () => window.removeEventListener('vac:clip-open', onOpen);
  }, [clip.id, legacyOpen, renderLegacy]);

  const [aspectLabel, aspectCls] = ASPECT[clip.format] || ASPECT.shorts_9_16;
  const secs = clipSeconds(clip);
  const tags = useMemo(() => tagList(clip.hashtags), [clip.hashtags]);
  const words = Array.isArray(clip.words) ? clip.words : [];
  const layoutName = layoutById(layoutFromBg(clip.bg)).name;
  const n = rank ?? index + 1;
  const name = () => clipFileName(title, index + 1);
  const copy = async (text, key) => { try { await navigator.clipboard.writeText(text); setCopied(key); setTimeout(() => setCopied(''), 1600); } catch {} };
  const saveTitle = () => { const v = title.trim(); if (v && v !== clip.title) persistClipEdit(clip, { title: v }).catch(() => {}); };
  const saveCaption = () => { if (caption !== (clip.socialCaption || clip.caption || '')) persistClipEdit(clip, { socialCaption: caption }).catch(() => {}); };
  const download = () => { if (!videoUrl) return; const a = document.createElement('a'); a.href = downloadHref(videoUrl, name()); a.download = name(); document.body.appendChild(a); a.click(); a.remove(); };
  const share = async () => {
    const text = postText({ ...clip, socialCaption: caption }, title);
    try {
      const blob = await (await fetch(downloadHref(videoUrl, name()))).blob();
      const file = new File([blob], name(), { type: 'video/mp4' });
      copy(text, 'share');
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title, text });
      else download();
    } catch (e) { if (e?.name !== 'AbortError') download(); }
  };

  return (
    <article ref={rootRef} data-testid="clip-result" className="studio-panel overflow-hidden animate-fadeup">
      <div className="grid gap-0 md:grid-cols-[minmax(220px,300px)_1fr]">
        <div className="relative bg-black p-3 md:p-4">
          <div className={'relative mx-auto w-full max-w-[300px] overflow-hidden rounded-xl bg-[#0B0B10] ' + aspectCls}>
            {videoUrl ? (
              <video ref={videoRef} src={videoUrl} controls playsInline preload="metadata" className="h-full w-full object-cover" />
            ) : <div className="grid h-full place-items-center p-4 text-center text-xs text-muted">This clip isn&apos;t available to play. Try generating it again.</div>}
            <div className="pointer-events-none absolute left-2 top-2 flex gap-1">
              <span className="studio-badge bg-lime text-ink">#{n}</span>
              <span className="studio-badge">{fmtDur(secs)}</span>
              <span className="studio-badge">{aspectLabel}</span>
            </div>
          </div>
          {onSelect && <label className="mt-2 flex items-center justify-center gap-2 text-xs text-soft"><input type="checkbox" className="h-4 w-4 accent-lime" checked={!!selected} onChange={e => onSelect(e.target.checked)} />Select for batch download</label>}
        </div>
        <div className="flex min-w-0 flex-col gap-4 p-4 md:p-5">
          <ViralityPanel clip={clip} compact />
          <div className="flex flex-col gap-1.5">
            <label htmlFor={'title-' + (clip.id || index)} className="studio-label">AI title · tap to edit</label>
            <input id={'title-' + (clip.id || index)} value={title} onChange={e => setTitle(e.target.value)} onBlur={saveTitle} maxLength={100} className="studio-input text-base font-bold sm:text-lg" />
            {clip.hook && <span className="text-xs text-soft"><span className="font-semibold text-white">Hook:</span> “{clip.hook}”</span>}
          </div>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            <span className="rounded-md border border-white/10 px-2 py-1 text-soft">Layout: <b className="text-white">{layoutName}</b></span>
            <span className="rounded-md border border-white/10 px-2 py-1 text-soft">Captions: <b className="text-white">{clip.captionTemplate ? templateById(clip.captionTemplate).name : (clip.pack ? clip.pack[0].toUpperCase() + clip.pack.slice(1) : 'Classic')}</b></span>
            <span className="rounded-md border border-white/10 px-2 py-1 text-soft">1080p</span>
            {clip.editedAt && <span className="rounded-md border border-lime/40 px-2 py-1 text-lime">Edited</span>}
          </div>
          <div className="grid grid-cols-3 gap-2">
            <button type="button" data-testid="clip-download" onClick={download} disabled={!videoUrl} className="btn-lime h-11 text-sm">⬇ Download</button>
            <button type="button" data-testid="clip-open-editor" onClick={() => setEditorOpen(true)} disabled={!videoUrl} className="studio-btn h-11">✎ Edit</button>
            <button type="button" data-testid="clip-copy" onClick={() => copy(postText({ ...clip, socialCaption: caption }, title), 'post')} className="studio-btn h-11">{copied === 'post' ? '✓ Copied' : '⧉ Copy caption'}</button>
          </div>
          <div className="flex flex-col gap-2">
            <div role="tablist" className="flex gap-1.5">
              {[['transcript', 'Transcript'], ['caption', 'Post caption']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={'studio-pill h-8 text-xs ' + (tab === k ? 'studio-pill-on' : '')}>{l}</button>)}
              <button type="button" onClick={share} disabled={!videoUrl} className="studio-pill ml-auto h-8 text-xs">{copied === 'share' ? '✓ Caption copied' : '↗ Share'}</button>
            </div>
            {tab === 'transcript'
              ? <div className="rounded-xl border border-white/[.07] bg-[#0B0B10] p-3"><TranscriptViewer words={words} videoRef={videoRef} maxHeight={180} /></div>
              : (
                <div className="flex flex-col gap-2 rounded-xl border border-white/[.07] bg-[#0B0B10] p-3">
                  <textarea value={caption} onChange={e => setCaption(e.target.value)} onBlur={saveCaption} rows={3} className="w-full resize-y bg-transparent text-[14px] leading-relaxed text-fg outline-none" placeholder="Write a caption for your post" />
                  {tags.length > 0 && <div className="flex flex-wrap gap-1.5">{tags.map(t => <span key={t} className="rounded-full bg-[#3DE0FF]/10 px-2 py-0.5 text-[12px] font-semibold text-[#7FEAFF]">{t}</span>)}</div>}
                  {clip.bestTime && <span className="text-[11px] text-muted">Best time to post: {clip.bestTime}</span>}
                </div>
              )}
          </div>
          {renderLegacy && (
            <button type="button" onClick={() => setLegacyOpen(o => !o)} aria-expanded={legacyOpen} className="self-start text-xs font-semibold text-lime">{legacyOpen ? 'Hide publish & monetize tools' : 'Publish, monetize & more tools →'}</button>
          )}
        </div>
      </div>
      {renderLegacy && legacyOpen && <div className="border-t border-white/[.07] p-3 md:p-4">{renderLegacy()}</div>}
      {editorOpen && (
        <StudioEditor clip={clip} isPro={isPro} onUpgrade={onUpgrade} onClose={() => setEditorOpen(false)}
          onRendered={async (u, patch) => { setVideoUrl(u); const ok = await persistClipEdit(clip, patch || { videoUrl: u }); force(x => x + 1); try { window.dispatchEvent(new CustomEvent('vac:clip-edited', { detail: { id: clip.id, videoUrl: u } })); } catch {} return ok; }} />
      )}
    </article>
  );
}
