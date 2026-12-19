// 振り返りの卓に出すドラ表示牌の枚数：その局面までにめくれている分だけ。
// 牌譜にはその局でめくれた表示牌がすべて入っているので、局の途中では槓の数から数え直す。
// めくれる時期は天鳳と同じ：暗槓はすぐ、明槓・加槓はその家が次に牌を切ったとき（または続けて槓をしたとき）。
import type { ReplayFrame } from '../core/replay';

const kans = (f: ReplayFrame) => f.seats.reduce((n, s) => n + s.melds.filter((m) => m.kind === 'daiminkan' || m.kind === 'ankan' || m.kind === 'kakan').length, 0);
const openKans = (f: ReplayFrame | undefined, seat: number) =>
  f ? f.seats[seat].melds.filter((m) => m.kind === 'daiminkan' || m.kind === 'kakan').length : 0;

/**
 * frames[index] の卓に出すドラ表示牌の枚数。
 * afterDiscard は、打牌した後の局面で描くとき（明槓・加槓の後の打牌でめくれた表示牌も出す）。
 */
export function shownDoraCount(frames: ReplayFrame[], index: number, total: number, afterDiscard = false): number {
  const f = frames[index];
  if (!f) return Math.min(1, total);
  if (f.end) return total;
  let n = 1 + kans(f);
  // この打牌の直前に明槓・加槓したばかりなら、その分はまだめくれていない
  // （続けて次の槓をすると前の槓の分はそこでめくれるので、待っているのは多くても1枚）
  if (!afterDiscard && openKans(f, f.seat) > openKans(frames[index - 1], f.seat)) n -= 1;
  return Math.max(1, Math.min(total, n));
}
