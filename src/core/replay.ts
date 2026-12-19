// 振り返り用：天鳳形式の1局を前から再生し、各打牌の直前の局面を作る
import { timeline } from './tenhou';
import { kindOf, type RoundLog, type Seat, type Tile } from './types';

export interface ReplayRiverTile { tile: Tile; tsumogiri: boolean; riichi: boolean; called: boolean }
export interface ReplayMeld { kind: 'chi' | 'pon' | 'daiminkan' | 'ankan' | 'kakan'; tiles: Tile[]; called?: Tile; from?: Seat }
export interface ReplaySeat {
  /** ツモった牌を除いた手牌（並べ替え済み） */
  hand: Tile[];
  /** この手番にツモった牌（鳴いた直後はなし） */
  drawn?: Tile;
  river: ReplayRiverTile[];
  melds: ReplayMeld[];
  riichi: boolean;
}

/** 打牌1回ぶんの局面。discardIndex は、その家の河の何枚目か（0始まり。槓は数えない） */
export interface ReplayFrame {
  seat: Seat;
  discardIndex: number;
  /** 実際に切った牌 */
  tile: Tile;
  tsumogiri: boolean;
  riichi: boolean;
  /** 打牌の直前の4家 */
  seats: [ReplaySeat, ReplaySeat, ReplaySeat, ReplaySeat];
  /** 局の終わり（最後の1コマだけ）：和了ならツモった牌・ロンした牌まで、流局ならその種類 */
  end?: ReplayEnd;
  /** この打牌の前に、同じ手番で槓（暗槓・加槓）をしたとき：槓をする直前（ツモった牌を持ったところ）の4家。続けて槓をしたら最後の槓の直前 */
  beforeKan?: { kind: 'ankan' | 'kakan'; seats: ReplayFrame['seats'] };
}
export interface ReplayEnd {
  kind: 'tsumo' | 'ron' | 'ryukyoku';
  winner?: Seat;
  from?: Seat;
  /** 和了牌 */
  tile?: Tile;
  /** 点数（例：満貫2000-4000点）と役、流局の種類 */
  points: string;
  yaku: string[];
  deltas: number[];
}

const sortTiles = (a: Tile[]) => [...a].sort((x, y) => kindOf(x) - kindOf(y) || x - y);
function removeOne(hand: Tile[], t: Tile) {
  let i = hand.indexOf(t);
  if (i < 0) i = hand.findIndex((x) => kindOf(x) === kindOf(t)); // 赤と黒の区別が付いていない記録への保険
  if (i < 0) throw new Error(`手牌に ${t} がない`);
  hand.splice(i, 1);
}

/** 各打牌の直前の局面を、局の時系列どおりに並べて返す */
export function replayFrames(log: RoundLog): ReplayFrame[] {
  const hands = log.seats.map((s) => [...s.haipai]);
  const drawn: (Tile | undefined)[] = [undefined, undefined, undefined, undefined];
  const rivers: ReplayRiverTile[][] = [[], [], [], []];
  const melds: ReplayMeld[][] = [[], [], [], []];
  const riichi = [false, false, false, false];
  const frames: ReplayFrame[] = [];
  let lastDiscard: { seat: Seat; idx: number } | null = null;
  let lastKakan: Tile | null = null; // 槍槓の和了牌（最後の出来事が加槓なら）
  const kanBefore: (ReplayFrame['beforeKan'])[] = [undefined, undefined, undefined, undefined]; // 槓をする直前の局面（次の打牌に付ける）

  const snapshot = () => [0, 1, 2, 3].map((s) => ({
    hand: sortTiles(hands[s]),
    drawn: drawn[s],
    river: rivers[s].map((r) => ({ ...r })),
    melds: melds[s].map((m) => ({ ...m, tiles: [...m.tiles] })),
    riichi: riichi[s],
  })) as ReplayFrame['seats'];

  for (const ev of timeline(log)) {
    const s = ev.seat;
    if (ev.type === 'take') {
      const e = ev.entry;
      if (e.kind === 'draw') { drawn[s] = e.tile; continue; }
      // 鳴き：直前の捨て牌を鳴かれた印にし、自分の牌を副露へ
      if (lastDiscard) rivers[lastDiscard.seat][lastDiscard.idx].called = true;
      for (const t of e.own) removeOne(hands[s], t);
      melds[s].push({ kind: e.kind, tiles: [e.called, ...e.own], called: e.called, from: e.from });
      drawn[s] = undefined;
      continue;
    }
    const e = ev.entry;
    // ツモった牌を手に入れてから考える
    const takeIn = () => { if (drawn[s] !== undefined) { hands[s].push(drawn[s]!); drawn[s] = undefined; } };
    if (e.kind === 'dummy') continue;
    if (e.kind === 'ankan') {
      kanBefore[s] = { kind: 'ankan', seats: snapshot() };
      takeIn();
      for (const t of e.tiles) removeOne(hands[s], t);
      melds[s].push({ kind: 'ankan', tiles: [...e.tiles] });
      continue;
    }
    if (e.kind === 'kakan') {
      kanBefore[s] = { kind: 'kakan', seats: snapshot() };
      takeIn();
      removeOne(hands[s], e.added);
      lastKakan = e.added;
      const pon = melds[s].find((m) => m.kind === 'pon' && kindOf(m.called!) === kindOf(e.called));
      if (pon) { pon.kind = 'kakan'; pon.tiles.push(e.added); } else melds[s].push({ kind: 'kakan', tiles: [e.called, ...e.own, e.added] });
      continue;
    }
    const tile = ev.tile ?? e.tile;
    lastKakan = null;
    frames.push({ seat: s, discardIndex: rivers[s].length, tile, tsumogiri: e.tsumogiri, riichi: e.riichi, seats: snapshot(), ...(kanBefore[s] ? { beforeKan: kanBefore[s] } : {}) });
    kanBefore[s] = undefined;
    takeIn();
    removeOne(hands[s], tile);
    rivers[s].push({ tile, tsumogiri: e.tsumogiri, riichi: e.riichi, called: false });
    if (e.riichi) riichi[s] = true;
    lastDiscard = { seat: s, idx: rivers[s].length - 1 };
  }
  // 局の終わり：和了した家の手牌に和了牌（ツモならツモった牌、ロンなら放銃牌）を並べた1コマを足す
  const raw = log.result.raw as unknown[];
  if (log.result.kind === 'agari') {
    const info = raw[2] as (number | string)[];
    const w = info[0] as Seat; const from = info[1] as Seat;
    const tsumo = w === from;
    const tile = tsumo ? drawn[w] : lastKakan ?? (lastDiscard ? rivers[lastDiscard.seat][lastDiscard.idx].tile : undefined);
    const seats = snapshot();
    if (tsumo) seats[w].drawn = tile;
    frames.push({
      seat: w, discardIndex: rivers[w].length, tile: tile ?? 0, tsumogiri: false, riichi: false, seats,
      end: { kind: tsumo ? 'tsumo' : 'ron', winner: w, from, tile, points: String(info[3] ?? ''), yaku: info.slice(4).map(String), deltas: (raw[1] as number[]) ?? [] },
    });
  } else {
    const dealer = (log.setup.kyoku % 4) as Seat;
    frames.push({
      seat: dealer, discardIndex: rivers[dealer].length, tile: 0, tsumogiri: false, riichi: false, seats: snapshot(),
      end: { kind: 'ryukyoku', points: String(raw[0] ?? '流局'), yaku: [], deltas: (raw[1] as number[]) ?? [0, 0, 0, 0] },
    });
  }
  return frames;
}
