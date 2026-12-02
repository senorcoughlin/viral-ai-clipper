'use client';
import { useEffect, useState } from 'react';
import { trackConversion } from '../lib/conversions';

const SITE = 'https://viralaiclipper.com';
const DISMISS_KEY = 'vac:share-app-dismissed';

export function shareText(isRef, credits = 10) {
  return isRef
    ? `I turn long videos into captioned TikToks, Reels and Shorts in about a minute with Viral AI Clipper. Sign up with my link and we both get ${credits} free credits:`
    : 'I turn long videos into captioned TikToks, Reels and Shorts in about a minute with Viral AI Clipper. 3 free generations a day:';
}

// "Share Viral AI Clipper" buttons: native share sheet, X, WhatsApp, copy link.
// Uses the signed-in user's referral link when given (or fetched), else the plain site link.
export default function ShareApp({ link: linkProp, credits: creditsProp, surface = 'card', dismissible = false, fetchRef = false }) {
  const [ref, setRef] = useState(null);
  const [copied, setCopied] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [canNative, setCanNative] = useState(false);
  useEffect(() => {
    setCanNative(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
    if (dismissible) { try { if (localStorage.getItem(DISMISS_KEY)) setHidden(true); } catch {} }
  }, [dismissible]);
  useEffect(() => {
    if (!fetchRef || linkProp || hidden) return;
    fetch('/api/referral', { cache: 'no-store' }).then(r => r.json()).then(d => { if (d?.link) setRef(d); }).catch(() => {});
  }, [fetchRef, linkProp, hidden]);
  if (hidden) return null;
  const link = linkProp || ref?.link || SITE;
  const isRef = link !== SITE;
  const credits = creditsProp || ref?.credits || 10;
  const text = shareText(isRef, credits);
  const done = (channel) => trackConversion('app_shared', { channel, surface, ref: isRef ? 1 : 0 });
  const open = (url, channel) => { done(channel); window.open(url, '_blank', 'noopener,noreferrer'); };
  const native = async () => {
    try { await navigator.share({ title: 'Viral AI Clipper', text, url: link }); done('native'); } catch {}
  };
  const copy = async () => {
    const t = `${text} ${link}`;
    try { await navigator.clipboard.writeText(t); } catch {
      const el = document.createElement('textarea'); el.value = t; document.body.appendChild(el); el.select(); document.execCommand('copy'); el.remove();
    }
    setCopied(true); done('copy'); setTimeout(() => setCopied(false), 1800);
  };
  const dismiss = () => { try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {} setHidden(true); };
  const btn = 'btn-ghost h-9 shrink-0 px-3 text-xs';
  const buttons = (
    <div className="flex flex-wrap gap-2">
      {canNative && <button type="button" onClick={native} className="btn-lime h-9 shrink-0 px-3 text-xs">Share…</button>}
      <button type="button" onClick={() => open(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link)}`, 'x')} className={btn}>Post on X</button>
      <button type="button" onClick={() => open(`https://wa.me/?text=${encodeURIComponent(`${text} ${link}`)}`, 'whatsapp')} className={btn}>WhatsApp</button>
      <button type="button" onClick={copy} className={btn}>{copied ? 'Copied ✓' : 'Copy message'}</button>
    </div>
  );
  if (surface === 'card') return <div className="mt-3">{buttons}</div>;
  return (
    <div className="flex flex-col gap-2.5 rounded-card border border-line2 bg-surface p-3 text-sm text-soft">
      <div className="flex items-start gap-3">
        <span className="min-w-0 flex-1">Know a creator who would use this? {isRef ? `Share your link and you both get ${credits} free credits when they sign up.` : 'Share Viral AI Clipper with them.'}</span>
        {dismissible && <button type="button" onClick={dismiss} aria-label="Dismiss" className="shrink-0 px-1 text-muted hover:text-fg">✕</button>}
      </div>
      {buttons}
    </div>
  );
}
