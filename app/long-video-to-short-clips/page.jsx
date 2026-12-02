import GuidePage, { guideMetadata } from '../../components/GuidePage';
import { proPriceCopy } from '../../lib/bftrial';
import { LIMIT_COPY } from '../../lib/limits';

export const revalidate = 300;
const p = proPriceCopy();

const path = '/long-video-to-short-clips';
export const metadata = guideMetadata({ path, title: "How to Turn a Long Video into Short Clips (Step-by-Step, Free)", description: "A practical guide to cutting a long video into short clips for TikTok, Reels and Shorts: picking moments, lengths, captions and hooks, by hand or with AI." });

const sections = [
 [
  "The manual way, and why it takes so long",
  [
   "Cutting a long video into shorts by hand looks like this: watch the whole thing, note the timestamps of good moments, cut each one in an editor, reframe from 16:9 to 9:16, add captions, export, then repeat for every clip. For a one-hour video that is often two to four hours of work.",
   "None of that is wasted if you enjoy editing. But most creators clip less than they should because of it, and the long video's best moments never get a second life."
  ]
 ],
 [
  "Step 1: Find the moments worth clipping",
  [
   "Good short clips usually share a few traits. Look for these, whether you are scanning by hand or checking AI picks:",
   [
    "A strong first line. The clip should start on a claim, a question or a surprise, not on a greeting.",
    "A single idea that resolves. The viewer should get a payoff before the clip ends.",
    "Emotion or energy. Laughter, disagreement, a confession or a reveal all hold attention.",
    "Context that stands alone. If the clip only makes sense after 40 minutes of setup, skip it."
   ]
  ]
 ],
 [
  "Step 2: Pick a length and format",
  [
   [
    "15 seconds: one punchline, tip or reaction.",
    "30 seconds: the sweet spot for most talking clips on TikTok, Reels and Shorts.",
    "45 to 60 seconds: short stories and explanations.",
    "3 to 15 minutes: full segments for YouTube or highlight reels, not for Shorts.",
    "Use 9:16 for TikTok, Reels and Shorts, 1:1 for feed posts and 16:9 for YouTube or X."
   ]
  ]
 ],
 [
  "Step 3: Reframe, caption and hook",
  [
   "Reframing means cropping the wide frame to a tall one while keeping the speaker in shot. Captions matter because many people watch muted at first. A hook line pinned to the top of the frame tells viewers in one glance why they should stay.",
   "Burned-in captions (part of the video image) work on every platform. Auto-captions inside each app vary in accuracy and placement, so burning them in gives you control."
  ]
 ],
 [
  "Doing it in minutes with Viral AI Clipper",
  [
   [
    "Open the Studio and paste a YouTube, Twitch, Kick or MP4 link, or upload a file.",
    "Choose the format, a clip length from 15 seconds to 15 minutes, and how many clips you want (up to 8 per video).",
    "The AI reads the transcript, picks moments using the traits above, cuts them, reframes them, burns in word-timed captions and writes a hook.",
    "Each clip gets a viral score with reasons. Post the high scorers first and skip the weak ones.",
    "Trim, edit caption words or change the hook, then download."
   ],
   `Videos can be up to ${LIMIT_COPY.max}. The free plan gives 3 generations a day; ${p.sentence}.`
  ]
 ],
 [
  "Step 4: Post on a schedule",
  [
   "One long video can feed a week of short posts. Post one or two clips a day across TikTok, Reels and Shorts, watch which ones hold viewers, and use that to choose the next batch. Link back to the full video in your bio or description so short-form viewers can find it."
  ]
 ]
];
const faqs = [
 ["How many clips can I get from one video?", "Up to 8 highlight clips per video per generation. A video under 2 minutes can also be kept as one whole clip."],
 ["What kind of videos clip best?", "Videos with clear speech: podcasts, interviews, talking-head videos, tutorials and commentary streams. The transcript is what the AI uses to find moments."],
 ["Will the AI pick the same moments I would?", "Not always. Treat its picks as a first edit. The viral score and reasons help you decide quickly, and you can trim any clip."],
 ["Is it free?", "Yes, 3 generations a day with no card. Free clips have a small watermark; Pro removes it."],
 ["Can I upload a file instead of a link?", `Yes, ${LIMIT_COPY.upload}.`]
];

export default function Page() {
  return <GuidePage path={path} h1={"How to turn a long video into short clips"} intro={"Every long video has a few moments that could work on their own as a 30-second clip. This guide covers how to find them, how long to make them, and how to reframe and caption them, by hand or in a few minutes with AI."} sections={sections} faqs={faqs} />;
}
