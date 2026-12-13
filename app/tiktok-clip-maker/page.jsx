import GuidePage, { guideMetadata } from '../../components/GuidePage';
import { proPriceCopy } from '../../lib/bftrial';
import { LIMIT_COPY } from '../../lib/limits';

export const revalidate = 300;
const p = proPriceCopy();

const path = '/tiktok-clip-maker';
export const metadata = guideMetadata({ path, title: "TikTok Clip Maker: Turn Long Videos into TikToks with AI (Free)", description: "Turn a YouTube video, podcast or stream replay into vertical TikTok clips with burned-in captions, a hook and a viral score. 3 free generations a day." });

const sections = [
 [
  "What a TikTok clip maker should actually do",
  [
   "Most people who search for a TikTok clip maker already have the content: a YouTube video, a podcast episode, a stream replay or a long recording on their phone. What they do not have is three hours to scrub through it, cut the good parts, reframe them to vertical and type out captions.",
   "Viral AI Clipper does those steps in one pass. You paste a link or upload an MP4, and you get back up to 8 vertical clips with word-timed captions, an optional hook line pinned to the top, and a score that tells you which clips are worth posting first."
  ]
 ],
 [
  "How to make TikToks from a long video",
  [
   [
    "Copy the link to your video. YouTube videos and Shorts, Twitch and Kick replays and direct MP4 links all work, or upload a file from your phone or computer.",
    "Open the Studio, paste the link and choose Vertical 9:16.",
    "Pick a clip length. 15 to 30 seconds suits fast tips and punchlines; 45 to 60 seconds suits stories. TikTok also accepts longer videos, so 3-minute segments are available too.",
    "Pick how many clips you want (1 to 8) and a caption pack. Bold gives big yellow captions that suit TikTok; Gameplay zooms in for stream clips.",
    "Generate, then sort by viral score. Fix any misheard caption words and re-render if needed.",
    "Download the clip. The TikTok button downloads the video, copies your caption and hashtags, and opens TikTok's upload page so you can post it yourself."
   ]
  ]
 ],
 [
  "TikTok settings that matter",
  [
   [
    "Format: 9:16 at 1080x1920. That fills the screen without TikTok adding bars.",
    "Captions: keep them in the middle-lower third so TikTok's caption text and buttons do not cover them. The Standard and Bold packs are placed for that.",
    "Hook: the first one to two seconds decide whether someone keeps watching. Use the hook overlay to state the payoff, for example \"The mistake that cost me 10k followers\".",
    "Length: shorter clips are easier to watch to the end, which helps reach. Only go long when the story needs it.",
    "Sound: clips keep the original audio. If you add a trending sound in TikTok, keep it quiet under the speech."
   ]
  ]
 ],
 [
  "Posting rhythm that works for most accounts",
  [
   "Consistency matters more than any single clip. One long video usually gives you several posts, so one generation can cover several days. Post the highest-scoring clip first, watch the retention graph in TikTok analytics, and lean into the kind of moment that holds people.",
   "If a clip flops, it is usually the opening. Try the same moment with a different hook line or start the clip a sentence later, right where the interesting part begins."
  ]
 ],
 [
  "Free vs Pro",
  [
   `The free plan gives 3 generations a day with no card; free clips carry a small, faint viralaiclipper.com mark. ${p.sentence}, with 200 generations a day, no watermark, batch processing of up to 10 links and Pro editing tools such as color looks, caption styles and your own @handle watermark.`
  ]
 ]
];
const faqs = [
 ["Is this TikTok clip maker free?", "Yes. You get 3 generations a day free, no signup and no card. Each generation is one video link and can return up to 8 clips."],
 ["Can it post to TikTok for me?", "No. You download the clip and post it yourself. The TikTok button copies your caption and opens TikTok's upload page to make that quick."],
 ["How long can the source video be?", `Up to ${LIMIT_COPY.max}. Free runs clip highlights from the first ${LIMIT_COPY.freeWindow}; Pro and credit runs use the full ${LIMIT_COPY.max}.`],
 ["Does it add captions automatically?", "Yes. Captions are timed to each spoken word and burned into the video, so they show up everywhere the clip is posted. You can edit the words and re-render."],
 ["Can I clip other creators for TikTok?", "Only with permission. Many streamers and podcasters run official clipping programs that allow it; see our Clipping programs page. Credit the creator in your caption."]
];

export default function Page() {
  return <GuidePage path={path} h1={"TikTok clip maker: long videos to TikToks in minutes"} intro={"Paste a YouTube link, a podcast, a stream replay or upload your own video. Viral AI Clipper finds the strongest moments, crops them to 9:16, burns in word-timed captions and scores each clip, so you can post to TikTok without editing every clip by hand."} sections={sections} faqs={faqs} />;
}
