// 写真から局を作る処理のテスト用：実際の牌譜から「写真に写るもの」を作る
import { replayTurns } from '../src/core/board';
import type { BoardSnapshot, Seat } from '../src/core/types';
import type { After, Draft, DraftMeld } from '../src/lib/photoBoard';

/** 実際の牌譜から「写真に写るもの」だけを取り出す：鳴かれた牌は河から消え、鳴いた時期は「鳴いたあと最初に切った牌」で表す */
export function photoOf(board: BoardSnapshot, ronTileInHand = false): Draft {
  const steps = replayTurns(board);
  const visibleBefore = (s: Seat, j: number) => board.seats[s].river.slice(0, j).filter((x) => x.calledBy === undefined).length;
  /** steps[k] のあと、その家が最初に切った河の位置（無ければ河の枚数） */
  const nextDiscard = (s: Seat, k: number) => {
    for (let i = k + 1; i < steps.length; i++) { const st = steps[i]; if (st.seat === s && st.kind === 'discard') return st.river; }
    return board.seats[s].river.length;
  };
  // 副露 → 写真での位置（加槓は元のポンと同じ副露）
  const meldNo = new Map<unknown, { seat: Seat; meld: number }>();
  board.seats.forEach((b, s) => { let n = 0; b.melds.forEach((m) => { if (m.kind !== 'kakan') meldNo.set(m, { seat: s as Seat, meld: n++ }); }); });
  const afterOf = new Map<unknown, After>();
  steps.forEach((st, k) => {
    if (st.kind !== 'call' && st.kind !== 'kan') return;
    const j = nextDiscard(st.seat, k);
    const rt = board.seats[st.seat].river[j];
    if (rt?.calledBy !== undefined) {
      const m = board.seats[rt.calledBy].melds.find((x) => x.kind !== 'ankan' && x.kind !== 'kakan' && x.from === st.seat && x.riverIndex === j);
      afterOf.set(st.meld, meldNo.get(m)!);
    } else afterOf.set(st.meld, visibleBefore(st.seat, j));
  });
  const r = board.result;
  const seats = board.seats.map((b) => {
    const melds: DraftMeld[] = [];
    b.melds.forEach((m) => {
      if (m.kind === 'ankan') melds.push({ kind: 'ankan', tiles: [...m.tiles], after: afterOf.get(m)! });
      else if (m.kind === 'kakan') {
        const pon = b.melds[m.ponIndex] as { called: number; own: number[]; from: Seat };
        const i = melds.findIndex((x) => x.kind === 'pon' && x.called === pon.called && x.from === pon.from);
        melds[i] = { kind: 'kakan', tiles: [pon.called, ...pon.own, m.added], called: pon.called, from: pon.from, ponAfter: melds[i].after, after: afterOf.get(m)! };
      } else melds.push({ kind: m.kind, tiles: [m.called, ...m.own], called: m.called, from: m.from, after: afterOf.get(m)! });
    });
    return { river: b.river.filter((x) => x.calledBy === undefined).map((x) => ({ tile: x.tile, riichi: !!x.riichi })), hand: [...b.hand], handVisible: true, melds };
  }) as Draft['seats'];
  let result: Draft['result'] = { kind: 'ryukyoku' };
  if (r.kind === 'agari' && r.winner === r.from) result = { kind: 'tsumo', winner: r.winner!, winTile: board.winTile! };
  else if (r.kind === 'agari') {
    const rv = seats[r.from!].river;
    const winTile = rv[rv.length - 1].tile;
    if (ronTileInHand) { rv.pop(); seats[r.winner!].hand.push(winTile); }
    result = { kind: 'ron', winner: r.winner!, from: r.from!, winTile };
  }
  if (result.kind === 'tsumo') seats[result.winner].hand.push(result.winTile!);
  return { seats, dora: board.setup.doraIndicators, ura: board.setup.uraIndicators, result, notes: '' };
}

/** 河の比較用（牌・鳴いた家・立直） */
export const strip = (b: { river: { tile: number; calledBy?: number; riichi?: boolean }[] }[]) =>
  b.map((s) => s.river.map((x) => [x.tile, x.calledBy ?? null, !!x.riichi]));
