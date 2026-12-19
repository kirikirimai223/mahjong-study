// もしも局面：その打牌の局面で、手の牌・河の牌・ドラ表示牌・点数・場風・本場・供託を変えたら、AI（Miai）の判断がどう変わるか。
// 変えた内容（WhatIfEdits）は元の出来事の番号で覚えておき、まとめて書き換えた出来事を作る。
// 自分の牌は、配牌から持っていたものなら配牌を、ツモってきたものならそのツモを書き換える。
// 局の最初からその局面までをエンジンに送り直す（その局面より後の出来事は使わない）
import { plain } from './gokujan';
import { MIAI_BOTS, optionValues, type MiaiBot, type MjaiEvent, type StepResult } from './mikiri';

/** 手の牌1枚と、どこから来たか（配牌の何枚目か、何番目の出来事のツモか） */
export type HandTile = { pai: string; from: { haipai: number } | { at: number } };

/** 席の何打目かの打牌について、その判断をした出来事（ツモ・チー・ポン）の番号。見つからなければ -1 */
export function decisionAt(evs: MjaiEvent[], seat: number, discardIndex: number): number {
  let n = 0;
  for (let i = 0; i < evs.length; i++) {
    const e = evs[i];
    if (e.type !== 'dahai' || e.actor !== seat) continue;
    if (n++ !== discardIndex) continue;
    let k = i - 1;
    if (evs[k]?.type === 'reach') k--;
    const d = evs[k];
    return d && d.actor === seat && ['tsumo', 'chi', 'pon'].includes(d.type) ? k : -1;
  }
  return -1;
}

/** 自分の牌がどこから来たかの名前（変えた内容を覚える鍵。h：配牌の何枚目、t：何番目の出来事のツモ） */
export const sourceKey = (h: HandTile) => ('haipai' in h.from ? `h:${h.from.haipai}` : `t:${h.from.at}`);

/** 出来事 upto まで（upto を含む）を見た後の、席の手の牌（鳴いた牌は除く）と、席の打牌ごとの「その牌がどこから来たか」 */
function traceHand(evs: MjaiEvent[], seat: number, upto: number): { hand: HandTile[]; cuts: Map<number, string> } {
  let hand: HandTile[] = [];
  const cuts = new Map<number, string>();
  const take = (pai: string, tsumogiri = false): HandTile | undefined => {
    // ツモ切りは最後にツモった牌。手出しは同じ牌（赤も同じ）を先に探し、無ければ赤と普通の五を同じに見る
    let i = tsumogiri ? hand.length - 1 : hand.findIndex((h) => h.pai === pai);
    if (i < 0) i = hand.findIndex((h) => plain(h.pai) === plain(pai));
    const t = hand[i];
    if (i >= 0) hand = hand.filter((_, k) => k !== i);
    return t;
  };
  for (let i = 0; i <= upto && i < evs.length; i++) {
    const e = evs[i];
    if (e.type === 'start_kyoku') hand = ((e.tehais as string[][])[seat] ?? []).map((pai, k) => ({ pai, from: { haipai: k } }));
    if (e.actor !== seat) continue;
    if (e.type === 'tsumo') hand.push({ pai: e.pai ?? '?', from: { at: i } });
    else if (e.type === 'dahai') {
      const t = take(e.pai ?? '', !!e.tsumogiri);
      if (t) cuts.set(i, sourceKey(t));
    } else if (e.type === 'chi' || e.type === 'pon' || e.type === 'daiminkan' || e.type === 'ankan') for (const c of (e.consumed as string[]) ?? []) take(c);
    else if (e.type === 'kakan') take(e.pai ?? '');
  }
  return { hand, cuts };
}

/** 出来事 upto まで（upto を含む）を見た後の、席の手の牌（鳴いた牌は除く） */
export const handAt = (evs: MjaiEvent[], seat: number, upto: number): HandTile[] => traceHand(evs, seat, upto).hand;

/** 席から見える、その牌の枚数（自分の手・鳴いた牌・捨て牌・ドラ表示牌） */
export function seenCount(evs: MjaiEvent[], seat: number, upto: number, pai: string): number {
  const k = plain(pai);
  const red = pai.endsWith('r');
  const is = (p: unknown) => typeof p === 'string' && (red ? p === pai : plain(p) === k);
  let n = handAt(evs, seat, upto).filter((h) => is(h.pai)).length;
  for (let i = 0; i <= upto && i < evs.length; i++) {
    const e = evs[i];
    if (e.type === 'start_kyoku' && is(e.dora_marker)) n++;
    if (e.type === 'dora' && is(e.dora_marker)) n++;
    if (e.type === 'dahai' && is(e.pai)) n++;
    // 鳴いた面子：鳴いた牌は捨て牌で数えたので、手から出した牌を足す（自分の分は手から抜けている）。加槓は足した牌
    if (['chi', 'pon', 'daiminkan'].includes(e.type)) n += ((e.consumed as string[]) ?? []).filter(is).length;
    if (e.type === 'ankan') n += ((e.consumed as string[]) ?? []).filter(is).length;
    if (e.type === 'kakan' && is(e.pai)) n++;
  }
  return n;
}

/** 替える牌の候補（萬子・筒子・索子は1〜9と赤五、その後に字牌） */
export const ALL_PAI = [
  ...['m', 'p', 's'].flatMap((s) => [...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${n}${s}`), `5${s}r`]),
  'E', 'S', 'W', 'N', 'P', 'F', 'C',
];

/** その局面での点数・場風・本場・供託（立直で出した1000点は、点数から引いて供託に足した後の値） */
export type Points = { scores: number[]; bakaze: string; honba: number; kyotaku: number };

/**
 * 変えた内容。どれも元の出来事の番号で覚える
 * tiles：牌の場所 → 新しい牌。場所は h:配牌の何枚目・t:自分のツモの番号・d:ほかの家の打牌の番号・o:ドラ表示牌の番号
 * tsumogiri：ほかの家の打牌の番号 → ツモ切りか
 */
export type WhatIfEdits = { tiles: Record<string, string>; tsumogiri: Record<number, boolean>; points: Points | null };
export const NO_EDITS: WhatIfEdits = { tiles: {}, tsumogiri: {}, points: null };

const startOf = (evs: MjaiEvent[]) => evs.find((e) => e.type === 'start_kyoku')!;
/** upto までに成立した立直の、席ごとの数 */
function reachesOf(evs: MjaiEvent[], upto: number): number[] {
  const n = [0, 0, 0, 0];
  evs.slice(0, upto + 1).forEach((e) => { if (e.type === 'reach_accepted') n[e.actor as number]++; });
  return n;
}
/** 供託の下限（この局で出した立直棒の数。これより少なくはできない） */
export const minKyotaku = (evs: MjaiEvent[], upto: number) => reachesOf(evs, upto).reduce((a, b) => a + b, 0);

export function pointsAt(evs: MjaiEvent[], upto: number): Points {
  const st = startOf(evs);
  const r = reachesOf(evs, upto);
  return {
    scores: (st.scores as number[]).map((v, i) => v - r[i] * 1000),
    bakaze: st.bakaze as string, honba: st.honba as number, kyotaku: (st.kyotaku as number) + minKyotaku(evs, upto),
  };
}

/** 変えた内容を反映した出来事を作る（元の出来事は変えない） */
export function applyEdits(evs: MjaiEvent[], seat: number, upto: number, ed: WhatIfEdits): MjaiEvent[] {
  const { cuts } = traceHand(evs, seat, upto);
  const reaches = reachesOf(evs, upto);
  return evs.map((e, i) => {
    if (e.type === 'start_kyoku') {
      const p = ed.points;
      return {
        ...e,
        dora_marker: ed.tiles[`o:${i}`] ?? e.dora_marker,
        tehais: (e.tehais as string[][]).map((h, s) => (s === seat ? h.map((pai, k) => ed.tiles[`h:${k}`] ?? pai) : h)),
        ...(p ? { scores: p.scores.map((v, s) => v + reaches[s] * 1000), bakaze: p.bakaze, honba: p.honba, kyotaku: Math.max(0, p.kyotaku - minKyotaku(evs, upto)) } : {}),
      };
    }
    if (e.type === 'dora') return { ...e, dora_marker: ed.tiles[`o:${i}`] ?? e.dora_marker };
    if (e.type === 'tsumo' && e.actor === seat) return { ...e, pai: ed.tiles[`t:${i}`] ?? e.pai };
    if (e.type === 'dahai') {
      const key = e.actor === seat ? cuts.get(i) ?? '' : `d:${i}`;
      return { ...e, pai: ed.tiles[key] ?? e.pai, tsumogiri: ed.tsumogiri[i] ?? e.tsumogiri };
    }
    return { ...e };
  });
}

/** 河の牌。key：牌の場所（鳴かれた牌は変えられないので null）、at：打牌の出来事の番号、fixedCut：手出し・ツモ切りを変えられない */
export type BoardRiver = { key: string | null; at: number; pai: string; tsumogiri: boolean; riichi: boolean; called: boolean; fixedCut: boolean };
export type BoardMeld = { kind: string; tiles: string[] };
export type Board = { hand: { key: string; pai: string }[]; rivers: BoardRiver[][]; melds: BoardMeld[][]; doras: { key: string; pai: string }[] };

/** 変えた内容を反映した、その局面の卓（自分の手・4人の河と鳴き・ドラ表示牌） */
export function boardAt(evs: MjaiEvent[], seat: number, upto: number, ed: WhatIfEdits): Board {
  const { hand, cuts } = traceHand(evs, seat, upto);
  const now = applyEdits(evs, seat, upto, ed);
  const rivers: BoardRiver[][] = [[], [], [], []];
  const melds: BoardMeld[][] = [[], [], [], []];
  const doras: Board['doras'] = [];
  const reached = [false, false, false, false]; // 立直の宣言牌まで切った
  let last: BoardRiver | null = null;
  for (let i = 0; i <= upto && i < now.length; i++) {
    const e = now[i];
    const a = e.actor as number;
    if (e.type === 'start_kyoku' || e.type === 'dora') doras.push({ key: `o:${i}`, pai: e.dora_marker as string });
    else if (e.type === 'dahai') {
      const riichi = now[i - 1]?.type === 'reach';
      // 自分の打牌は手の牌とつながっているので、手出し・ツモ切りは変えない。立直の後はいつもツモ切り
      last = { key: a === seat ? cuts.get(i) ?? null : `d:${i}`, at: i, pai: e.pai ?? '', tsumogiri: !!e.tsumogiri, riichi, called: false, fixedCut: a === seat || reached[a] };
      rivers[a].push(last);
      if (riichi) reached[a] = true;
    } else if (e.type === 'chi' || e.type === 'pon' || e.type === 'daiminkan') {
      if (last) { last.called = true; last.key = null; }
      melds[a].push({ kind: e.type, tiles: [e.pai ?? '', ...(e.consumed as string[])] });
    } else if (e.type === 'ankan') melds[a].push({ kind: 'ankan', tiles: [...(e.consumed as string[])] });
    else if (e.type === 'kakan') {
      const m = melds[a].find((x) => x.kind === 'pon' && plain(x.tiles[0]) === plain(e.pai ?? ''));
      if (m) { m.kind = 'kakan'; m.tiles.push(e.pai ?? ''); }
    }
  }
  return { hand: hand.map((h) => { const key = sourceKey(h); return { key, pai: ed.tiles[key] ?? h.pai }; }), rivers, melds, doras };
}

/** 場所 key の元の牌 */
function originalPai(evs: MjaiEvent[], seat: number, key: string): string {
  const n = Number(key.slice(2));
  if (key[0] === 'h') return (startOf(evs).tehais as string[][])[seat][n];
  return ((key[0] === 'o' ? evs[n].dora_marker : evs[n].pai) as string | undefined) ?? '';
}

/**
 * 場所 key の牌を替えるときの候補。seen：いま見えている枚数（赤五も普通の五に数える）、cur：いまの牌、
 * off：選べない（替えると見える枚数が4枚、赤五は1枚を超える）
 */
export type TileChoice = { pai: string; seen: number; cur: boolean; off: boolean };
export function tileChoices(evs: MjaiEvent[], seat: number, upto: number, ed: WhatIfEdits, key: string): TileChoice[] {
  const now = applyEdits(evs, seat, upto, ed);
  const cur = ed.tiles[key] ?? originalPai(evs, seat, key);
  return ALL_PAI.map((pai) => {
    const seen = seenCount(now, seat, upto, plain(pai));
    // 替える前の牌は無くなるので、その1枚は数えない
    const full = seen - (plain(cur) === plain(pai) ? 1 : 0) >= 4;
    const redUsed = pai.endsWith('r') && cur !== pai && seenCount(now, seat, upto, pai) >= 1;
    return { pai, seen, cur: cur === pai, off: full || redUsed };
  });
}

/** 場所 key の牌を to に替える（元の牌に戻したら、変えた内容から消す） */
export function editTile(evs: MjaiEvent[], seat: number, ed: WhatIfEdits, key: string, to: string): WhatIfEdits {
  const tiles = { ...ed.tiles };
  if (originalPai(evs, seat, key) === to) delete tiles[key]; else tiles[key] = to;
  return { ...ed, tiles };
}

/** ほかの家の打牌（出来事 at）を、手出し・ツモ切りにする */
export function editCut(evs: MjaiEvent[], ed: WhatIfEdits, at: number, tsumogiri: boolean): WhatIfEdits {
  const cuts = { ...ed.tsumogiri };
  if (!!evs[at].tsumogiri === tsumogiri) delete cuts[at]; else cuts[at] = tsumogiri;
  return { ...ed, tsumogiri: cuts };
}

/** 変えた点数などの数（4人の点数・場風・本場・供託をそれぞれ1つに数える） */
const pointChanges = (a: Points, b: Points) =>
  a.scores.filter((v, i) => v !== b.scores[i]).length + Number(a.bakaze !== b.bakaze) + Number(a.honba !== b.honba) + Number(a.kyotaku !== b.kyotaku);

export function editPoints(evs: MjaiEvent[], upto: number, ed: WhatIfEdits, points: Points): WhatIfEdits {
  return { ...ed, points: pointChanges(points, pointsAt(evs, upto)) ? points : null };
}

/** 変えた場所の数（同じ打牌の牌と、手出し・ツモ切りは1つに数える） */
export function countEdits(evs: MjaiEvent[], upto: number, ed: WhatIfEdits): number {
  const places = new Set([...Object.keys(ed.tiles), ...Object.keys(ed.tsumogiri).map((i) => `d:${i}`)]);
  return places.size + (ed.points ? pointChanges(ed.points, pointsAt(evs, upto)) : 0);
}

/**
 * エンジンの結果を、比べやすい一覧にする。key：打牌は牌（dahai:9p）、立直して打つなら reach:9p、ほかは種類（hora・ankan など）
 * p：選ぶ確率、ev：期待値（pt）、win：和了率（0〜1。リーチ・ダマ・副露の合計）
 */
export type WhatIfRow = { key: string; p: number; ev: number | null; win: number | null };
export function whatIfRows(r: StepResult | null | undefined, bot: MiaiBot): WhatIfRow[] {
  if (!r?.top_k?.length) return [];
  const qs = optionValues(r);
  const rows = new Map<string, WhatIfRow>();
  r.top_k.forEach((c, k) => {
    const e = c.mjai;
    if (!e) return;
    const key = e.type === 'dahai' ? `dahai:${plain(e.pai ?? '')}` : e.type === 'reach_dahai' ? `reach:${plain(e.pai ?? '')}` : e.type;
    const ev = qs ? qs[k] * MIAI_BOTS[bot].pt : null;
    const win = c.outcome && c.outcome.length >= 18 ? c.outcome.slice(0, 18).reduce((a, b) => a + b, 0) : null;
    const cur = rows.get(key);
    // 手出しとツモ切りなど、同じ名前は1つにまとめる（確率は足し、期待値・和了率は確率の高い方）
    if (cur) rows.set(key, { key, p: cur.p + c.prob, ev: cur.p >= c.prob ? cur.ev : ev, win: cur.p >= c.prob ? cur.win : win });
    else rows.set(key, { key, p: c.prob, ev, win });
  });
  return [...rows.values()].sort((a, b) => b.p - a.p);
}
