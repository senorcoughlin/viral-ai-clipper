'use client';
import Script from 'next/script';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { ADSENSE_CLIENT, ADSENSE_SLOTS, isAdSenseEnabled } from '../lib/adsense';

// Do not load Auto ads on the paid Studio flow, checkout, or signed-in app tools.
const BLOCKED = /^\/(studio|admin|success|cancel|assets|channel|connectors|permissions)(\/|$)/;
const AD_SEL = 'ins.adsbygoogle, .google-auto-placed, [data-google-query-id], iframe[id^="aswift_"], iframe[id^="google_ads_iframe"]';

export function shouldLoadAdSense(pathname) {
  return isAdSenseEnabled() && !!pathname && !BLOCKED.test(pathname);
}

export function AdSenseScript() {
  const pathname = usePathname() || '/';
  const allow = shouldLoadAdSense(pathname);
  useEffect(() => {
    if (allow) return;
    const hide = () => {
      document.querySelectorAll(AD_SEL).forEach((el) => {
        el.style.setProperty('display', 'none', 'important');
      });
    };
    hide();
    const mo = new MutationObserver(hide);
    mo.observe(document.documentElement, { childList: true, subtree: true });
    const t = setTimeout(() => mo.disconnect(), 4000);
    return () => { mo.disconnect(); clearTimeout(t); };
  }, [allow, pathname]);
  if (!allow) return null;
  return (
    <Script
      id="adsense-auto"
      async
      src={`https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${ADSENSE_CLIENT}`}
      crossOrigin="anonymous"
      strategy="afterInteractive"
    />
  );
}

export function AdSlot({ slotKey, className = '' }) {
  const pathname = usePathname() || '/';
  const slot = ADSENSE_SLOTS[slotKey];
  const ready = shouldLoadAdSense(pathname) && !!slot;
  useEffect(() => {
    if (!ready) return;
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch {}
  }, [ready, slot]);
  if (!ready) return null;
  return (
    <aside aria-label="Advertisement" className={`mx-auto my-10 max-w-3xl px-2 py-10 ${className}`}>
      <span className="mb-3 block text-center text-[10px] font-semibold uppercase tracking-[.14em] text-muted">Advertisement</span>
      <ins
        className="adsbygoogle"
        style={{ display: 'block', minHeight: 90 }}
        data-ad-client={ADSENSE_CLIENT}
        data-ad-slot={slot}
        data-ad-format="horizontal"
        data-full-width-responsive="true"
      />
    </aside>
  );
}
