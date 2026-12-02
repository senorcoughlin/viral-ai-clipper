import GuidePage, { guideMetadata } from '../../components/GuidePage';
import { proPriceCopy } from '../../lib/bftrial';
import { LIMIT_COPY } from '../../lib/limits';

export const revalidate = 300;
const p = proPriceCopy();

const path = '/kick-clip-maker';
export const metadata = guideMetadata({ path, title: "Kick Clip Maker: Turn Kick VODs into TikToks and Shorts with AI", description: "Paste a Kick VOD link and get vertical highlight clips with captions, a hook and a viral score, ready for TikTok, Shorts and Reels. Free to try." });

const sections = [
 [
  "Clipping Kick streams without scrubbing for hours",
  [
   "Kick streams run long, and the best moments are buried: a clutch play at hour two, a reaction in the middle of chat drama, a story told between games. Clippers who post those moments fast are the ones who grow, and plenty of streamers pay clippers through campaigns or their own programs.",
   "Viral AI Clipper takes a Kick replay link and finds the moments for you. It cuts them, reframes them to vertical, zooms in for gameplay if you want, burns in captions and scores each one."
  ]
 ],
 [
  "How to clip a Kick VOD",
  [
   [
    "On Kick, open the streamer's Videos tab and copy the link to a past broadcast. Links look like kick.com/<channel>/videos/<id> or kick.com/video/<id>.",
    "Open the Studio, paste the link and choose Vertical 9:16.",
    "Choose the Gameplay caption pack for gaming streams (it punches in so the action fills the frame), or Standard or Bold for IRL and talk streams.",
    "Pick a length (30 seconds is a good start) and how many clips you want, up to 8.",
    "Generate, review by viral score, adjust trims or caption words, and download.",
    "Add the streamer's name in your caption and post to TikTok, Shorts or Reels."
   ],
   `Replays can be up to ${LIMIT_COPY.max} long. On the free plan we clip highlights from the first ${LIMIT_COPY.freeWindow}; Pro and credit runs cover the full ${LIMIT_COPY.max}. Very long VODs take several minutes to process.`
  ]
 ],
 [
  "Rules first: permission and credit",
  [
   "Only clip streamers who allow it. Many Kick streamers welcome fan clips, and some run paid clipping campaigns with clear rules about watermarks, credit and where you may post. Read those rules before you post, keep a screenshot of the permission, and credit the streamer in every caption.",
   "Our Clipping permissions page lets you keep a simple list of who allows clipping and any revenue split you agreed. The Clipping programs page lists places to find paid campaigns."
  ]
 ],
 [
  "What makes a stream clip work",
  [
   [
    "Start at the reaction, not the setup. If the payoff is a scream at 0:25, start the clip at 0:18.",
    "Keep it short. 20 to 40 seconds is plenty for most stream moments.",
    "Use big, centered captions. Gameplay audio is chaotic, and captions carry the joke.",
    "Write a hook that names the situation: \"He did not expect chat to notice this\".",
    "Post soon after the stream. Stream clips are most interesting while the stream is still being talked about."
   ]
  ]
 ],
 [
  "Free vs Pro",
  [
   `Free gives 3 generations a day with a small watermark. ${p.sentence}: no watermark, 200 generations a day and batches of up to 10 links, which helps when you clip several streamers.`
  ]
 ]
];
const faqs = [
 ["Which Kick links work?", "Kick past broadcast (VOD) links, such as kick.com/<channel>/videos/<id> or kick.com/video/<id>."],
 ["Can it clip a Kick stream while it is live?", "Live clipping currently works for Twitch channels. For Kick, wait for the broadcast to end and paste the VOD link."],
 ["Does it work for Twitch too?", "Yes. Twitch VODs, Twitch clips and live Twitch channels (the last 5 to 15 minutes) all work. See our Twitch clipping guide."],
 ["Is it free?", "Yes, 3 generations a day with no card. Each generation can return up to 8 clips."],
 ["Can I make money clipping Kick streams?", "Some streamers and campaign platforms pay clippers per view. Earnings are never guaranteed, and you need the streamer's permission."]
];

export default function Page() {
  return <GuidePage path={path} h1={"Kick clip maker: Kick VODs to Shorts and TikToks"} intro={"Paste a Kick replay link and Viral AI Clipper finds the best moments, crops them to 9:16, burns in captions and scores every clip, so you can post stream highlights while they are still fresh."} sections={sections} faqs={faqs} />;
}
