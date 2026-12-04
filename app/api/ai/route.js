export const dynamic = 'force-dynamic';
export const maxDuration = 30;

import { NextResponse } from 'next/server';
import { routeGuard } from '../../../lib/ratelimit';

import { geminiGenerate } from '../../../lib/gemini';
import { groqChat } from '../../../lib/groq';

const TOOLS = {
  hooks: 'Generate 8 short viral hooks (under 12 words) for TikTok/Reels/Shorts. Return a JSON array of strings only.',
  captions: 'Write 3 ready-to-post captions with hashtags and a CTA. Return JSON: {"captions":[{"text":"...","hashtags":"#a #b #c","cta":"..."}]}',
  script: 'Write a 30-second spoken script for a short video. Return JSON: {"script":"...","beats":["0-3s hook","3-20s value","20-30s CTA"]}',
  ideas: 'Generate 10 content ideas with a hook and why it could go viral. Return JSON: {"ideas":[{"title":"...","hook":"...","why":"..."}]}',
  titles: 'Generate 10 punchy titles under 60 characters. Return a JSON array of strings only.',
  rewrite: 'Rewrite the text to be sharper, more spoken, and more viral. Return JSON: {"versions":["...","...","..."]}',
  cta: 'Write 6 strong CTAs for the end of a short. Return a JSON array of strings only.',
  commentary: 'Write an original commentary voiceover script (about 20-40 seconds spoken) a clipper can record over this clip: add context, a personal take, and reaction, not a transcript repeat. Return JSON: {"script":"...","hook":"on-screen hook under 8 words"}',
  thumbnails: 'Write 5 image prompts for a high-click YouTube/TikTok thumbnail. Return JSON: {"prompts":["..."]}',
};

export async function POST(request) {
  const limited = await routeGuard(request, 'ai', 120, 3600);
  if (limited) return limited;
  const { tool, input } = await request.json().catch(() => ({}));
  const instruction = TOOLS[tool];
  if (!instruction || !String(input || '').trim()) {
    return NextResponse.json({ success: false, message: 'Missing tool or input' }, { status: 400 });
  }
  if (!process.env.GEMINI_API_KEY && !process.env.GROQ_API_KEY) return NextResponse.json({ success: false, message: 'AI key missing' }, { status: 500 });

  const prompt = `${instruction}\n\nTopic or text:\n${String(input).slice(0, 4000)}`;
  try {
    // Groq (free tier) first; Gemini only if Groq can't answer.
    const q = await groqChat({ prompt, maxTokens: 1400, temperature: 0.7, timeoutMs: 15000, perCallMs: 12000, label: 'groq ai', json: false,
      accept: (t) => { try { return !!JSON.parse(t.match(/\{[\s\S]*\}|\[[\s\S]*\]/)[0]); } catch { return false; } } });
    if (q.ok) {
      try {
        const m = q.text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
        return NextResponse.json({ success: true, tool, result: JSON.parse(m[0]) });
      } catch {}
    }
    if (!process.env.GEMINI_API_KEY) return NextResponse.json({ success: false, message: 'AI request failed', detail: String(q.error || '').slice(0, 400) }, { status: 502 });
    const g = await geminiGenerate({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 1200 },
    }, { label: 'gemini ai', timeoutMs: 27000, primaryMs: 10000, fallbackMs: 12000 });
    if (!g.ok) return NextResponse.json({ success: false, message: 'AI request failed', detail: String(g.error || '').slice(0, 400) }, { status: 502 });
    const data = g.data;
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const match = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    let result = match ? JSON.parse(match[0]) : { text };
    return NextResponse.json({ success: true, tool, result });
  } catch (e) {
    return NextResponse.json({ success: false, message: e?.message || 'AI failed' }, { status: 500 });
  }
}
