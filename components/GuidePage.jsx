import SimpleHeader from './SimpleHeader';
import { AdSlot } from './AdSense';
import { offerPublic, proPriceCopy } from '../lib/bftrial';

export const GUIDES = [
  ['/free-ai-clip-maker', 'Free AI clip maker'],
  ['/youtube-shorts-clip-maker', 'YouTube Shorts clip maker'],
  ['/podcast-to-shorts', 'Podcast to Shorts'],
  ['/how-to-clip-twitch-streams', 'How to clip Twitch streams'],
  ['/opus-clip-alternative', 'Opus Clip alternative'],
  ['/tiktok-clip-maker', 'TikTok clip maker'],
  ['/instagram-reels-clip-maker', 'Instagram Reels maker'],
  ['/kick-clip-maker', 'Kick clip maker'],
  ['/long-video-to-short-clips', 'Long video to short clips'],
  ['/auto-captions-for-short-videos', 'Auto captions for short videos'],
  ['/viral-hook-examples', 'Viral hook examples'],
];

const SITE = 'https://viralaiclipper.com';
// Setting openGraph here replaces the root file-based image, so point at it explicitly.
export const OG_IMAGE = { url: `${SITE}/opengraph-image`, width: 1200, height: 630, alt: 'Viral AI Clipper — turn one video into up to 8 viral clips' };

export function guideMetadata({ path, title, description }) {
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: path },
    openGraph: { type: 'article', url: `${SITE}${path}`, siteName: 'Viral AI Clipper', title, description, images: [OG_IMAGE] },
    twitter: { card: 'summary_large_image', title, description, images: [OG_IMAGE.url] },
  };
}

// Static long-form guide with FAQ + SoftwareApplication JSON-LD and a CTA.
export default function GuidePage({ path, h1, intro, sections, faqs }) {
  const deal = offerPublic();
  const ld = [
    {
      '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'Viral AI Clipper', url: SITE,
      applicationCategory: 'MultimediaApplication', operatingSystem: 'Web',
      offers: [
        { '@type': 'Offer', price: '0', priceCurrency: 'USD', name: 'Free' },
        { '@type': 'Offer', price: deal.active ? '9.99' : '19.99', priceCurrency: 'USD', name: deal.active ? 'Pro (monthly, Black Friday deal)' : 'Pro (monthly)' },
        { '@type': 'Offer', price: deal.active ? '99.99' : '199.99', priceCurrency: 'USD', name: deal.active ? 'Pro (yearly, Black Friday deal)' : 'Pro (yearly)' },
      ],
    },
    {
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Viral AI Clipper', item: SITE },
        { '@type': 'ListItem', position: 2, name: h1, item: `${SITE}${path}` },
      ],
    },
    {
      '@context': 'https://schema.org', '@type': 'FAQPage',
      mainEntity: faqs.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
    },
  ];
  return (
    <main className="min-h-screen bg-ink text-fg">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(ld).replace(/</g, '\\u003c') }} />
      <SimpleHeader />
      <article className="mx-auto max-w-2xl px-5 py-12">
        <p className="eyebrow">Guide</p>
        <h1 className="mt-2 font-display text-3xl font-extrabold leading-tight tracking-tight text-white md:text-[42px]">{h1}</h1>
        <p className="mt-4 text-[16px] leading-relaxed text-soft">{intro}</p>
        <Cta />
        {sections.map(([h, body]) => (
          <section key={h} className="mt-10">
            <h2 className="font-display text-2xl font-extrabold tracking-tight text-white">{h}</h2>
            {body.map((b, i) => Array.isArray(b)
              ? <ul key={i} className="mt-3 list-disc space-y-2 pl-5 text-[15px] leading-relaxed text-soft">{b.map(li => <li key={li}>{li}</li>)}</ul>
              : <p key={i} className="mt-3 text-[15px] leading-relaxed text-soft">{b}</p>)}
          </section>
        ))}
        <AdSlot slotKey="guide" />
        <section className="mt-10">
          <h2 className="font-display text-2xl font-extrabold tracking-tight text-white">FAQ</h2>
          {faqs.map(([q, a]) => (
            <div key={q} className="mt-4">
              <h3 className="font-semibold text-fg">{q}</h3>
              <p className="mt-1 text-[15px] leading-relaxed text-soft">{a}</p>
            </div>
          ))}
        </section>
        <Cta />
        <nav className="mt-12 border-t border-line/60 pt-6 text-sm">
          <div className="mb-2 font-semibold text-muted">More guides</div>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {GUIDES.filter(([p]) => p !== path).map(([p, l]) => <a key={p} href={p} className="text-lime">{l}</a>)}
            <a href="/tools" className="text-lime">Free AI tools</a>
            <a href="/tutorial" className="text-lime">Tutorial</a>
            <a href="/#pricing" className="text-lime">Pricing</a>
          </div>
        </nav>
      </article>
    </main>
  );
}

function Cta() {
  return (
    <div className="mt-8 rounded-2xl border border-line2 bg-surface p-5">
      <div className="font-display text-lg font-extrabold text-white">Try it on your next video</div>
      <p className="mt-1 text-sm text-soft">Paste a YouTube link or upload an MP4. 3 free generations a day, no card needed.{offerPublic().active ? ` ${proPriceCopy().deal}.` : ''}</p>
      <a href="/#pricing" className="mt-2 inline-block text-sm font-semibold text-lime no-underline">{offerPublic().active ? 'See the Black Friday deal' : 'See pricing'}</a>
      <a href="/studio" className="btn-lime mt-4 inline-flex h-11 items-center px-5 no-underline">Open the Studio — make clips free</a>
    </div>
  );
}
