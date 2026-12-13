import GuidePage, { guideMetadata } from '../../components/GuidePage';
import { proPriceCopy } from '../../lib/bftrial';
import { LIMIT_COPY } from '../../lib/limits';

export const revalidate = 300;
const p = proPriceCopy();

const path = '/instagram-reels-clip-maker';
export const metadata = guideMetadata({ path, title: "Instagram Reels Maker from Long Videos: AI Clips with Captions", description: "Turn long videos into Instagram Reels with AI. Get 9:16 or 1:1 clips with burned-in captions, a hook and a viral score. Free to try, no card needed." });

const sections = [
 [
  "Reels from content you already have",
  [
   "Reels reward accounts that post short video often, and the easiest source is the long content you already made: a YouTube video, a webinar, a podcast, a livestream or a talk filmed on your phone. Viral AI Clipper pulls the best moments out of it and turns them into Reels-ready clips.",
   "It is built for people who do not want to learn an editor. You choose a format, a length and a caption style, and the AI does the cutting, reframing and captioning."
  ]
 ],
 [
  "Step by step: long video to Reels",
  [
   [
    "Paste a YouTube link, a Twitch or Kick replay, or a direct MP4 link in the Studio. You can also upload a video file up to 500 MB.",
    "Choose Vertical 9:16 for Reels and Stories, or Square 1:1 if you want the clip to look right in the feed grid too.",
    "Pick a length. 15 to 30 seconds is a good default for Reels; 60 seconds works for a short story or tutorial.",
    "Pick a caption pack. Podcast keeps captions small and calm for talking heads; Bold is louder for tips and hype.",
    "Generate, review clips by viral score, fix any caption words and download.",
    "The Reels button downloads the clip, copies your caption and opens Instagram so you can upload it yourself."
   ]
  ]
 ],
 [
  "Getting Reels right",
  [
   [
    "Keep important text away from the bottom fifth of the frame, where Instagram shows your caption, username and audio. Burned-in captions from the Standard and Podcast packs sit above that area.",
    "Lead with the payoff. Reels are swiped faster than long videos are clicked. Start on the sentence that makes someone curious, not on \"So, today I want to talk about\".",
    "Pick a cover frame in Instagram that shows a face and readable text. It matters for the grid and the Reels tab.",
    "Use the same clip on TikTok and Shorts. One download works on all three, which triples the chance a moment finds its audience."
   ]
  ]
 ],
 [
  "Who this is for",
  [
   "Coaches turning a webinar into a week of Reels. Podcasters sharing the best two minutes of an episode. Small businesses turning a product demo into short clips. Streamers posting highlights. In each case, the long recording is the raw material and the AI does the first edit, which you can then refine.",
   "If you want more control, the Studio lets you trim each clip, edit caption words, add hook text and, on Pro, pick color looks and caption styles."
  ]
 ],
 [
  "Free vs Pro",
  [
   `Free: 3 generations a day, up to 8 clips each, with a small viralaiclipper.com mark. ${p.sentence}, with no watermark, 200 generations a day and batch processing.`
  ]
 ]
];
const faqs = [
 ["What size should an Instagram Reel be?", "Reels are vertical 9:16. Viral AI Clipper exports 1080x1920 for vertical clips, which displays full-screen in the Reels tab."],
 ["Can it post to Instagram for me?", "No. You download the clip and post it yourself. The Reels button copies your caption and opens Instagram to speed that up."],
 ["Can I make square posts too?", "Yes. Choose Square 1:1 for Instagram and Facebook feed posts, or Wide 16:9 for YouTube and X."],
 ["How long can my source video be?", `Up to ${LIMIT_COPY.max}. Uploads can be ${LIMIT_COPY.upload}.`],
 ["Do I need an account?", "No. A free account only keeps your clips saved and lets you use purchases on other devices."]
];

export default function Page() {
  return <GuidePage path={path} h1={"Turn long videos into Instagram Reels with AI"} intro={"Paste a link or upload a video and get vertical Reels with captions burned in, a hook line and a viral score for each clip. No editing timeline and no card needed to start."} sections={sections} faqs={faqs} />;
}
