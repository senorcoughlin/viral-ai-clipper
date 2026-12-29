// YouTube subtitles fetched by the first invocation must survive hand-offs to fresh servers.
// Stored per job, separate from the shared transcript cache.
import { gzipSync, gunzipSync } from 'node:zlib';
import { kvEnabled, kvGetJson, kvSetJson } from './kv';
import { fetchYoutubeSubtitles } from './subtitles';

const TTL = 6 * 3600;
const key = (id) => `jobsubs:${id}`;
const empty = () => ({ text: '', segments: [] });
const defaults = { enabled: () => kvEnabled, get: kvGetJson, set: kvSetJson, fetch: fetchYoutubeSubtitles };

export function startJobSubtitles(ctx, { jobId, cont, videoUrl }, deps = defaults) {
  if (!cont) {
    ctx.subsNeedsSave = !!jobId;
    return deps.fetch(videoUrl, 60000);
  }
  return (async () => {
    const saved = jobId && deps.enabled() ? await deps.get(key(jobId)).catch(() => null) : null;
    if (saved?.z) {
      try {
        const segments = JSON.parse(gunzipSync(Buffer.from(saved.z, 'base64')).toString('utf8'))
          .map(([start, end, text]) => ({ start, end, text }));
        if (segments.length) {
          console.log('youtube subtitles restored', { words: segments.length });
          return { text: segments.map(s => s.text).join(' '), segments };
        }
      } catch (e) { console.warn('saved youtube subtitles unreadable', e?.message); }
    }
    if (saved?.none) return empty();
    // Jobs already running before this change, or a fetch that hadn't finished at hand-off.
    // Don't spend another download-API request once clips have already been picked.
    if (ctx.resumeHq || !jobId || !deps.enabled()) return empty();
    ctx.subsNeedsSave = true;
    return deps.fetch(videoUrl, 60000);
  })().catch((e) => { console.warn('subtitle restore failed', e?.message); return empty(); });
}

export async function saveJobSubtitles(ctx, jobId, waitMs = 5000, deps = defaults) {
  if (!jobId || !ctx?.subsP || !ctx.subsNeedsSave || !deps.enabled()) return false;
  let timer;
  try {
    const sub = await Promise.race([
      Promise.resolve(ctx.subsP),
      new Promise(resolve => { timer = setTimeout(() => resolve(null), Math.max(0, waitMs)); }),
    ]);
    if (!sub) return false;
    const s = (sub.segments || []).map(x => [x.start, x.end, x.text]);
    const value = s.length
      ? { z: gzipSync(Buffer.from(JSON.stringify(s))).toString('base64') }
      : { none: true };
    const ok = await deps.set(key(jobId), value, TTL);
    if (ok !== false) ctx.subsNeedsSave = false;
    return ok !== false;
  } catch (e) {
    console.warn('saving youtube subtitles failed', e?.message);
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
