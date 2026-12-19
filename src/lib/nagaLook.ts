// 振り返りの「表示：NAGA風」で使う計算：得点ボード（残り枚数）、槓の棒、終局の見込みのグラフ、期待順位
import type { ReplayFrame, ReplaySeat } from '../core/replay';
import { type NagaDecision, type NagaOutlook } from './naga';

/** 相対の席（0 自家・1 下家・2 対面・3 上家）の色。NAGAの画面と同じ */
export const SEAT_COLORS = ['#ffffff', '#34d3c3', '#f47ad3', '#ffb03a'];
export const REL_NAME = ['自家', '下家', '対面', '上家'];
/** 終局の見込みの並び（NAGAの end_type と同じ）と色 */
export const END_KINDS = [
  { label: '和了', color: '#7bd88f' },
  { label: '放銃', color: '#ff6b7d' },
  { label: '横移動', color: '#ffe16b' },
  { label: '流局', color: '#8a93ad' },
];
/** 順位の見込みの色（1位から） */
export const RANK_COLORS = ['#ffffff', '#d6b3ff', '#a36be0', '#6d38b0'];

export const KAN_NAME: Record<string, string> = { ankan: '暗槓', kakan: '加槓' };
/** 槓の評価（skip・ankan・kakan）から、手牌の右に出す棒（暗槓・加槓）。槓できない局面は無し */
export const kanBars = (kan: Record<string, number> | null | undefined) =>
  Object.entries(kan ?? {}).filter(([k]) => k in KAN_NAME).map(([key, p]) => ({ key, p }));

/** その局面で、打牌する家の槓の評価を出すか：槓の直前の局面か、槓をせずに切った局面だけ（槓をした後の打牌には出さない） */
export const kanToShow = (d: Pick<NagaDecision, 'kan' | 'realKan'> | undefined, type: number, kanStep: boolean) =>
  kanStep || !d?.realKan || d.realKan === 'skip' ? d?.kan?.[type] ?? null : null;

/** 打牌の直前の、山に残っているツモの枚数（4人打ち・王牌14枚。最初は70）。チー・ポンの後の打牌はツモが無く、暗槓・加槓は嶺上のぶん1枚減る */
export function wallLeft(seats: ReplaySeat[]): number {
  let draws = 0;
  for (const s of seats) {
    draws += s.river.length + (s.drawn !== undefined ? 1 : 0);
    for (const m of s.melds) {
      if (m.kind === 'chi' || m.kind === 'pon') draws -= 1;
      if (m.kind === 'ankan' || m.kind === 'kakan') draws += 1;
    }
  }
  return Math.max(0, 70 - draws);
}

/** 順位の見込み（1位〜4位の確率）→ 期待順位 */
export const expectedRank = (rank: number[]) => rank.reduce((a, p, r) => a + p * (r + 1), 0) / Math.max(1e-9, rank.reduce((a, p) => a + p, 0));

/** 局面ごとの、その家の終局の見込み（グラフ用）。見込みの無い局面は直前の局面の値を使い、最初から無ければ null */
export function outlookSeries(frames: Pick<ReplayFrame, 'seat' | 'discardIndex' | 'end'>[], outlookAt: (seat: number, discardIndex: number) => NagaOutlook | undefined, seat: number): (number[] | null)[] {
  let last: number[] | null = null;
  return frames.map((f) => {
    const o = f.end ? undefined : outlookAt(f.seat, f.discardIndex);
    if (o?.end?.[seat]) last = o.end[seat];
    return last;
  });
}
