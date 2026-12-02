import Link from 'next/link';
import { LIMIT_COPY } from '../../lib/limits';

export const metadata = {
  title: 'Tutorial: Turn a Video into Viral Clips',
  description: 'Beginner tutorial: turn a YouTube video into captioned TikTok, Reels and Shorts clips in four steps, then find a clipping program and post.',
  alternates: { canonical: '/tutorial' },
};

const JOURNEY = [
  { t: 'Choose a campaign', d: 'Pick a creator or paid clipping program to clip for.', href: '/programs', cta: 'Browse programs' },
  { t: 'Check its rules', d: 'Confirm clipping is allowed, the platforms, and any credit or split rules.', href: '/permissions', cta: 'Permission template' },
  { t: 'Create a clip', d: 'Paste the video link in the Studio and generate.', href: '/studio', cta: 'Open Studio' },
  { t: 'Review captions', d: 'Fix any words (timing adjusts automatically), add a hook and your own commentary.', href: '/studio', cta: 'Edit in Studio' },
  { t: 'Publish', d: 'Download, then open YouTube Shorts, TikTok or Reels with your caption copied.', href: '/connectors', cta: 'Publishing options' },
  { t: 'Track and submit results', d: 'Log views and submit approved posts to the campaign for payout.', href: '/monetize', cta: 'Monetization checklist' },
];

const STEPS = [
  { n: '01', title: 'Paste a YouTube link', desc: `Copy any public YouTube URL and paste it in the box on the home page. It works with long videos (up to ${LIMIT_COPY.max}), Shorts, and interviews.` },
  { n: '02', title: 'Pick length and how many clips', desc: 'Choose 15, 30, or 60 seconds. Then pick 1 clip if you want it fast, or up to 8 if you want more options.' },
  { n: '03', title: 'Hit Clip and wait for the first one', desc: 'The AI finds the best moments, cuts them, and burns a caption. The first clip appears as soon as it is ready. You do not have to wait for all of them.' },
  { n: '04', title: 'Download and post', desc: 'Download the clip and post it yourself. For YouTube Shorts, TikTok, Reels or X, download the clip and the button opens the app with your caption copied. Create a free account so your clips stay saved.' },
];

export default function Tutorial() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-8 px-5 py-16">
      <Link href="/" className="text-sm text-lime hover:underline">← Back home</Link>
      <div className="flex flex-col gap-3">
        <span className="eyebrow">Tutorial</span>
        <h1 className="font-display text-4xl font-extrabold tracking-tight text-white">New here? Start here.</h1>
        <p className="text-base leading-relaxed text-soft">Four steps. No editing skills needed. Your first clip is ready in about a minute.</p>
      </div>
      <div className="grid gap-4">
        {STEPS.map(s => (
          <article key={s.n} className="card flex flex-col gap-2 p-6">
            <div className="flex items-center gap-3">
              <span className="grid h-8 w-8 place-items-center rounded-full bg-lime text-sm font-bold text-ink">{s.n}</span>
              <h2 className="font-display text-lg font-extrabold text-white">{s.title}</h2>
            </div>
            <p className="text-sm leading-relaxed text-soft">{s.desc}</p>
          </article>
        ))}
      </div>
      <section className="card flex flex-col gap-4 p-6" id="earn">
        <div className="flex flex-col gap-1">
          <span className="eyebrow">Earn with clips</span>
          <h2 className="font-display text-2xl font-extrabold text-white">The full path, start to payout</h2>
        </div>
        <ol className="grid gap-3">
          {JOURNEY.map((j, i) => (
            <li key={j.t} className="flex flex-col gap-2 rounded-input border border-line2 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-lime text-xs font-bold text-lime">{i + 1}</span>
                <div><p className="font-semibold text-white">{j.t}</p><p className="text-sm text-soft">{j.d}</p></div>
              </div>
              <Link href={j.href} className="btn-ghost h-9 shrink-0 self-start px-3 text-xs no-underline sm:self-center">{j.cta}</Link>
            </li>
          ))}
        </ol>
      </section>
      <div className="card flex flex-col gap-3 p-6">
        <h2 className="font-display text-lg font-extrabold text-white">Beginner tips</h2>
        <ul className="grid gap-2 text-sm text-soft">
          <li>• Start with 1 clip and 15 seconds if you want the fastest result.</li>
          <li>• Longer videos give the AI more moments to choose from.</li>
          <li>• You get 3 free generations a day. 1 generation = 1 video link, up to 8 clips. A batch of 3 links uses 3. Failed runs are not counted.</li>
          <li>• Credits: 1 credit = 1 extra generation, and they never expire. Pro gives 200 generations a day with no watermark.</li>
          <li>• Your clips also show up on the Assets page.</li>
          <li>• Publishing: download the clip and post it yourself. YouTube Shorts, TikTok, Reels and X open the app with your caption copied, so you attach the downloaded clip there.</li>
        </ul>
      </div>
      <Link href="/" className="btn-lime h-12 no-underline">Start clipping</Link>
    </main>
  );
}
