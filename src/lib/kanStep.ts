// 振り返りの局面に、槓をする直前（ツモってきた牌を持ったところ）の1コマを足す。
// 槓の判断（するか、しないで切るか）は、この1コマで見る。
import type { ReplayFrame } from '../core/replay';

/** 振り返りの1コマ。kanStep があれば、その家が槓をする直前の局面（打牌の局面ではない） */
export type ReviewFrame = ReplayFrame & { kanStep?: 'ankan' | 'kakan' };

/** 槓をした打牌の前に、槓をする直前の1コマを入れる。家と何打目は、槓のあとの打牌と同じ */
export function withKanSteps(frames: ReplayFrame[]): ReviewFrame[] {
  return frames.flatMap((f): ReviewFrame[] => {
    if (!f.beforeKan || f.end) return [f];
    const { beforeKan, ...rest } = f;
    return [{ ...rest, tile: -1, tsumogiri: false, riichi: false, seats: beforeKan.seats, kanStep: beforeKan.kind }, f];
  });
}

/** 局面の URL の書き方（?p=家-何打目、槓の直前は末尾に k） */
export const frameKey = (f: { seat: number; discardIndex: number; kanStep?: string; end?: unknown }) => `${f.seat}-${f.discardIndex}${f.kanStep ? 'k' : ''}`;

/** ?p= の値から局面の番号を探す（見つからなければ -1） */
export function findFrame(frames: ReviewFrame[], q: string): number {
  const m = /^(\d+)-(\d+)(k?)$/.exec(q);
  if (!m) return -1;
  const s = Number(m[1]); const d = Number(m[2]); const k = m[3] === 'k';
  return frames.findIndex((f) => f.seat === s && f.discardIndex === d && !!f.kanStep === k);
}
