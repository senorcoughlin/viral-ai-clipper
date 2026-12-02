import GuidePage, { guideMetadata } from '../../components/GuidePage';
import { proPriceCopy } from '../../lib/bftrial';

export const revalidate = 300;
const p = proPriceCopy();

const path = '/auto-captions-for-short-videos';
export const metadata = guideMetadata({ path, title: "Auto Captions for Short Videos: Burned-In, Word-Timed, Free", description: "Add word-timed, burned-in captions to TikToks, Reels and Shorts automatically. Pick a caption style, fix any words and re-render. Free to try." });

const sections = [
 [
  "Why captions matter so much on short video",
  [
   "A large share of short-form viewers start a video with the sound off, scrolling in public or late at night. If the words are not on screen, the clip has about a second to convince them to unmute, and most will not. Captions keep the story moving for everyone, and they help viewers follow fast speech, accents and noisy audio.",
   "Captions also act as visual rhythm. Two or three words popping on at a time keeps eyes on the screen, which is why most popular short clips use that style."
  ]
 ],
 [
  "Burned-in vs platform captions",
  [
   "Each app has its own auto-captions, but they vary in accuracy, look different on every platform, and sometimes are switched off by the viewer. Burned-in captions are part of the video image, so they look the same on TikTok, Reels, Shorts, X and anywhere else you post.",
   "The trade-off is that burned-in captions cannot be turned off, so placement and accuracy matter. That is why you should be able to edit the words before the final render."
  ]
 ],
 [
  "How Viral AI Clipper captions your clips",
  [
   [
    "It gets the transcript from YouTube captions when available, or transcribes the audio.",
    "Captions are timed to each spoken word and appear in short 2 to 3 word chunks.",
    "You choose a caption pack: Standard (clean white, lower third), Bold (big yellow for hype and tips), Podcast (smaller and calm for talking heads) or Gameplay (big, mid-screen, with a slight zoom).",
    "If a name or term is wrong, edit the words in the Studio and re-render that clip.",
    "Pro adds more caption styles, words-per-line control, accent colors and .srt caption file downloads."
   ]
  ]
 ],
 [
  "Caption tips that hold attention",
  [
   [
    "Keep captions out of the bottom fifth of a 9:16 frame, where apps show usernames and buttons.",
    "Use high contrast: white or yellow text with a dark outline reads on any background.",
    "Fewer words per line reads faster. Two to three words is ideal for fast talkers.",
    "Proofread names and numbers. A misspelled guest name is the most common caption mistake.",
    "Pair captions with a hook line at the top of the frame so the topic is clear before anyone reads a word."
   ]
  ]
 ],
 [
  "Captions come with every clip",
  [
   `You do not need a separate caption tool. Every clip from a link or upload comes captioned. The free plan includes 3 generations a day; ${p.sentence}.`
  ]
 ]
];
const faqs = [
 ["Are the captions automatic?", "Yes. Every clip is captioned automatically, timed to each word, and burned into the video."],
 ["Can I fix wrong words?", "Yes. Edit the caption text on any clip in the Studio and re-render it."],
 ["Can I download an .srt file?", "Yes, on Pro. Free clips have captions burned in only."],
 ["Which languages work?", "Captions work best for English. Other languages can work when the video has captions on YouTube or clear speech, but accuracy varies."],
 ["Can I turn captions off?", "Yes. Switch off auto captions before you generate and the clips come out without burned-in text, for example if you plan to add captions in another app."]
];

export default function Page() {
  return <GuidePage path={path} h1={"Auto captions for TikToks, Reels and Shorts"} intro={"Captions decide whether a muted viewer keeps watching. Viral AI Clipper burns word-timed captions into every clip automatically, in a style that fits your content, and lets you fix any word before you post."} sections={sections} faqs={faqs} />;
}
