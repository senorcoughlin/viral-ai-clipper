import { NextResponse } from 'next/server';
import { raffleMonth, closeAt, stats, monthLabel, sessionMonth, publicWinnerState } from '../../../lib/raffle';

export const dynamic = 'force-dynamic';

// Public raffle status: real entry counts for the current month, closing time, last winner (first name + initial).
// Public status is cached 45s per instance; the CDN also caches the response.
let memo = { at: 0, month: '', body: null };
export async function GET(request) {
  const url = new URL(request.url);
  const month = raffleMonth();
  let body = memo.month === month && Date.now() - memo.at < 45000 ? memo.body : null;
  if (!body) {
  const [s, winners] = await Promise.all([stats(month), publicWinnerState()]);
  body = {
    month,
    monthLabel: monthLabel(month),
    closesAt: closeAt(month),
    entrants: s.entrants,
    entries: s.votes,
    lastWinner: winners.lastWinner,
    congratulation: winners.congratulation,
    pastWinners: winners.pastWinners,
  };
  memo = { at: Date.now(), month, body };
  }
  const sid = url.searchParams.get('session');
  if (sid) body = { ...body, session: { logged: !!(await sessionMonth(sid)) } };
  return NextResponse.json(body, { headers: { 'Cache-Control': sid ? 'no-store' : 'public, s-maxage=15, stale-while-revalidate=30' } });
}
