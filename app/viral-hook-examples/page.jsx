import GuidePage, { guideMetadata } from '../../components/GuidePage';

export const revalidate = 300;

const path = '/viral-hook-examples';
export const metadata = guideMetadata({ path, title: "40 Viral Hook Examples for TikTok, Reels and Shorts (Templates)", description: "Copy-and-adapt hook templates for short videos, grouped by type: curiosity, mistakes, results, stories, lists and contrarian takes, plus how to test them." });

const sections = [
 [
  "What a hook is and why it decides everything",
  [
   "The hook is the first one to three seconds of a short video: the opening line, plus any text on screen. On TikTok, Reels and Shorts, viewers decide in that window whether to keep watching. A great clip with a slow opening often gets fewer views than an average clip with a sharp one.",
   "A good hook does one of three things: it opens a question the viewer wants answered, it promises a specific payoff, or it shows a moment of tension. The templates below are grouped by which of those they use. Swap the brackets for your own topic."
  ]
 ],
 [
  "Curiosity hooks",
  [
   [
    "\"Nobody talks about this part of [topic].\"",
    "\"I tried [thing] for 30 days. Here is what actually happened.\"",
    "\"This is why your [thing] keeps [problem].\"",
    "\"The reason [surprising fact] will change how you [action].\"",
    "\"I did not believe this until I saw it.\"",
    "\"Watch what happens when [unexpected action].\"",
    "\"There is one setting in [tool] almost nobody uses.\""
   ]
  ]
 ],
 [
  "Mistake and warning hooks",
  [
   [
    "\"Stop doing [common habit] if you want [result].\"",
    "\"The biggest mistake I made with [topic].\"",
    "\"If you are [audience], do not [action] until you watch this.\"",
    "\"[Number] signs your [thing] is [problem].\"",
    "\"I wasted [time or money] so you do not have to.\"",
    "\"Everyone gets this wrong about [topic].\""
   ]
  ]
 ],
 [
  "Result and proof hooks",
  [
   [
    "\"How I went from [before] to [after] in [time].\"",
    "\"This one change got me [specific result].\"",
    "\"Here is exactly what I did to [result], step by step.\"",
    "\"Before and after [action]. The difference is wild.\"",
    "\"The [cheap or simple thing] that beat [expensive thing].\"",
    "\"[Result] with no [usual requirement].\""
   ]
  ]
 ],
 [
  "Story hooks",
  [
   [
    "\"So this happened on stream today.\"",
    "\"I almost quit [thing] because of this.\"",
    "\"The moment I realized [lesson].\"",
    "\"My [guest, boss, friend] said something I cannot stop thinking about.\"",
    "\"This is the worst [experience] I have ever had.\"",
    "\"Nobody in the room expected what he said next.\"",
    "\"It took me [time] to figure this out.\""
   ]
  ]
 ],
 [
  "List and how-to hooks",
  [
   [
    "\"3 things I wish I knew before [action].\"",
    "\"The easiest way to [result], explained in 30 seconds.\"",
    "\"[Number] free tools that feel illegal to know.\"",
    "\"Do this before you [common action].\"",
    "\"How to [result] if you are a complete beginner.\"",
    "\"Save this for the next time you [situation].\"",
    "\"My [number]-step routine for [result].\""
   ]
  ]
 ],
 [
  "Contrarian and debate hooks",
  [
   [
    "\"Unpopular opinion: [take].\"",
    "\"[Popular advice] is wrong. Here is why.\"",
    "\"You do not need [thing everyone says you need].\"",
    "\"[Expert] vs [beginner]: who was right?\"",
    "\"I disagree with [well-known idea], and here is the proof.\"",
    "\"This is going to make some people angry.\"",
    "\"Is [thing] actually worth it? Honest answer.\""
   ]
  ]
 ],
 [
  "How to use hooks when you clip long videos",
  [
   "When you cut a short from a podcast, stream or long video, the speaker's first sentence is rarely a good hook. Two fixes work well: start the clip later, on the sentence where the interesting part begins, and add a hook line as on-screen text that states the payoff.",
   "Viral AI Clipper writes an AI hook for each clip and pins it to the top of the frame. You can edit it in the Studio, or generate more hook options with the free Hooks tool on our AI tools page. Test two different hooks on the same moment across TikTok and Shorts, and keep the style that holds viewers longer in your analytics."
  ]
 ],
 [
  "Rules of thumb",
  [
   [
    "Be specific. \"I saved $312 on groceries\" beats \"I saved money\".",
    "Match the hook to the payoff. Clickbait that the clip does not deliver hurts retention and trust.",
    "Keep on-screen hooks under about 8 words so they can be read in a second.",
    "Say it and show it. The spoken first line and the text overlay should support each other."
   ]
  ]
 ]
];
const faqs = [
 ["How long should a hook be?", "One to three seconds spoken, and under about 8 words as on-screen text."],
 ["Should the hook be spoken or on screen?", "Both when possible. Many viewers start muted, so on-screen text carries the hook until they unmute."],
 ["Can AI write hooks for my clips?", "Yes. Viral AI Clipper adds an AI hook to each clip, which you can edit, and the free Hooks tool on the AI tools page writes more options."],
 ["Do these hooks work on YouTube Shorts and Reels too?", "Yes. The same principles apply on TikTok, Shorts and Reels: give a reason to stay in the first seconds."],
 ["What if my clip has no good opening line?", "Start the clip a little later, where the interesting part begins, and use a text hook to set it up."]
];

export default function Page() {
  return <GuidePage path={path} h1={"40 viral hook examples for short videos"} intro={"The first few seconds of a TikTok, Reel or Short decide whether anyone sees the rest. Here are hook templates you can adapt, grouped by type, plus how to use them when you clip long videos."} sections={sections} faqs={faqs} />;
}
