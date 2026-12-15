/**
 * 牌の数え方を1か所にまとめる。
 *
 * 局のデータには、家ごとに「開始時の手牌（配牌）」「河（ツモ牌つき・なし）」「副露」「終局の手牌（倒した手牌・写真の手牌）」が
 * 別々に入っていて、その時点の手牌はどこにも保存していない。エディタの手牌表示・パレットの残り枚数・入力チェック・
 * 天鳳形式への出力は、すべてここの関数でそれを数える（場所ごとに数え方を書くと、入れ方が増えたときにずれるので）。
 */
import { knownTiles, sortTiles } from './board';
import { type BoardSnapshot, type Meld, type Seat, type SeatBoard, type Tile, SEATS, kindOf, tileName } from './types';

const isRed = (t: Tile) => t >= 51 && t <= 53;
const RED_OF: Record<number, Tile> = { 15: 51, 25: 52, 35: 53 };

/** 副露に手牌から出した牌（チー・ポン・明槓の自分の牌、暗槓の4枚、加槓の1枚） */
export function meldHandTiles(melds: readonly Meld[]): Tile[] {
  return melds.flatMap((m) => (m.kind === 'ankan' ? m.tiles : m.kind === 'kakan' ? [m.added] : m.own));
}
/** 副露の数から決まる、手牌の枚数（ツモ牌を除く） */
export const handLimitOf = (b: Pick<SeatBoard, 'melds'>) => 13 - 3 * b.melds.filter((m) => m.kind !== 'kakan').length;
/** 開始時の手牌（13枚）と終局の手牌の両方がある家。ツモの中身は「終局の手牌＋手から出した牌−配牌」で決まる */
export const usesFinalHand = (b: Pick<SeatBoard, 'haipai' | 'hand'>) => (b.haipai ?? []).length === 13 && b.hand.length > 0;

/**
 * 入力の終わりの時点の手牌（ツモ待ちの牌は含めない）。分からない牌の数を unknown で返す。
 *   配牌と終局の手牌がある … 終局の手牌そのもの（足りない分が unknown）
 *   配牌だけ             … 配牌＋入れたツモ−切った牌−副露に使った牌（ツモを入れていない巡の分が unknown）
 *   終局の手牌だけ        … 終局の手牌
 */
export function currentHand(b: SeatBoard): { tiles: Tile[]; unknown: number } {
  const limit = handLimitOf(b);
  if (usesFinalHand(b) || (b.haipai ?? []).length === 0) return { tiles: sortTiles([...b.hand]), unknown: Math.max(0, limit - b.hand.length) };
  const hand = [...(b.haipai ?? [])];
  const lose: Tile[] = [];
  for (const r of b.river) { if (r.draw !== undefined) hand.push(r.draw); lose.push(r.tile); }
  for (const m of b.melds) if ((m.kind === 'ankan' || m.kind === 'kakan') && m.draw !== undefined) hand.push(m.draw);
  lose.push(...meldHandTiles(b.melds));
  for (const t of lose) { const i = hand.indexOf(t); if (i >= 0) hand.splice(i, 1); } // 手にない牌はツモ未入力の巡で引いた牌
  return { tiles: sortTiles(hand), unknown: Math.max(0, limit - hand.length) };
}

/** 卓の上で、牌の種類ごとに何枚使われているか（赤は赤の番号でも数える）。extra は入力途中の牌（選んだツモ・副露の牌） */
export function tileCounts(board: BoardSnapshot, extra: readonly Tile[] = []): Map<number, number> {
  const c = new Map<number, number>();
  const add = (t: Tile) => { c.set(kindOf(t), (c.get(kindOf(t)) ?? 0) + 1); if (isRed(t)) c.set(t, (c.get(t) ?? 0) + 1); };
  knownTiles(board).forEach(add); // 配牌の牌は、河・副露・終局の手牌のどれかと同じ牌なので二重に数えない
  extra.forEach(add);
  return c;
}
/** 残り枚数：赤ありなら各色の五は「赤1枚＋普通の五3枚」、赤なしなら普通の五4枚で赤は0枚 */
export function remainingOf(t: Tile, c: Map<number, number>, aka: boolean): number {
  if (isRed(t)) return aka ? 1 - (c.get(t) ?? 0) : 0;
  const all = c.get(kindOf(t)) ?? 0;
  if (RED_OF[t] && aka) return 3 - (all - (c.get(RED_OF[t]) ?? 0));
  return 4 - all;
}

/** パレットで選んだ牌を置く場所 */
export type Place =
  | { kind: 'river'; seat: Seat; mode: 'append' | 'before' | 'replace'; idx?: number }
  | { kind: 'draw'; seat: Seat; idx: number }      // 河の idx 打目の前のツモ
  | { kind: 'haipai'; seat: Seat; idx?: number }   // 開始時の手牌（idx があれば差し替え）
  | { kind: 'hand'; seat: Seat; idx?: number }     // 終局の手牌（idx があれば差し替え）
  | { kind: 'loose' };                             // 卓のどこにも置かない（ドラ表示・副露の牌・ツモ牌の選択など）

/** 盤面の写しに、牌を置いたことにする */
export function placeTile(board: BoardSnapshot, t: Tile, place: Place): BoardSnapshot {
  const b2 = structuredClone(board);
  if (place.kind === 'loose') return b2;
  const sb = b2.seats[place.seat];
  if (place.kind === 'river') {
    const i = place.idx;
    if (place.mode === 'replace' && i !== undefined && sb.river[i]) sb.river[i] = { ...sb.river[i], tile: t };
    else if (place.mode === 'before' && i !== undefined) sb.river.splice(i, 0, { tile: t });
    else sb.river.push({ tile: t });
  } else if (place.kind === 'draw') {
    if (sb.river[place.idx]) sb.river[place.idx].draw = t;
  } else if (place.kind === 'haipai') {
    const arr = (sb.haipai ??= []);
    if (place.idx !== undefined && arr[place.idx] !== undefined) arr[place.idx] = t; else arr.push(t);
  } else if (place.idx !== undefined && sb.hand[place.idx] !== undefined) {
    sb.hand[place.idx] = t;
  } else {
    sb.hand.push(t);
  }
  return b2;
}

/**
 * パレットの残り枚数：その場所に t を置いたとして、5枚目（赤なら2枚目）にならないか。
 * 置いても卓の牌が増えない場所（配牌にある牌をその家の河に入れる、後で切った牌をツモに入れる、など）なら、
 * 今4枚見えていても選べる。どの場所も同じ数え方なので、置き場所が増えても数え方を書き足さなくてよい。
 */
export function remainingAt(board: BoardSnapshot, t: Tile, place: Place, extra: readonly Tile[] = []): number {
  const aka = board.meta.rule.aka !== 0;
  if (place.kind === 'loose') return remainingOf(t, tileCounts(board, extra), aka);
  return remainingOf(t, tileCounts(placeTile(board, t, place), extra), aka) + 1;
}

/**
 * 入力のどの操作のあとでも守られているはずの約束。破れていれば、その説明を返す（入力チェックではなく、エディタの作りの確認用）。
 *   ・河の「鳴かれた」印と副露が1対1で対応する（加槓は元のポンを指す）
 *   ・同じ牌が5枚以上にならない
 *   ・開始時の手牌は13枚まで、手牌は副露の数から決まる枚数まで
 */
export function invariantErrors(board: BoardSnapshot): string[] {
  const out: string[] = [];
  SEATS.forEach((s) => {
    const b = board.seats[s];
    b.river.forEach((r, i) => {
      if (r.calledBy === undefined) return;
      const n = board.seats[r.calledBy].melds.filter((m) => m.kind !== 'ankan' && m.kind !== 'kakan' && m.from === s && m.riverIndex === i).length;
      if (n !== 1) out.push(`席${s}の河${i}（${tileName(r.tile)}）の鳴かれた印に対応する副露が${n}つ`);
    });
    b.melds.forEach((m, i) => {
      if (m.kind === 'kakan') {
        const pon = b.melds[m.ponIndex];
        if (!pon || pon.kind !== 'pon') out.push(`席${s}の副露${i}（加槓）の元がポンでない`);
        return;
      }
      if (m.kind === 'ankan') return;
      const src = board.seats[m.from]?.river[m.riverIndex];
      if (!src || src.calledBy !== s) out.push(`席${s}の副露${i}の元になる河の牌（席${m.from}の${m.riverIndex}）に鳴かれた印がない`);
      else if (kindOf(src.tile) !== kindOf(m.called)) out.push(`席${s}の副露${i}の鳴いた牌（${tileName(m.called)}）が河の牌（${tileName(src.tile)}）と違う`);
    });
    if ((b.haipai ?? []).length > 13) out.push(`席${s}の開始時の手牌が${b.haipai!.length}枚`);
    if (b.hand.length > handLimitOf(b) + 1) out.push(`席${s}の終局の手牌が${b.hand.length}枚（${handLimitOf(b)}枚まで）`);
  });
  const c = tileCounts(board);
  for (const [k, n] of c) if (k < 50 && n > 4) out.push(`${tileName(k)}が${n}枚`);
  return out;
}
