// もしも局面：その打牌の局面で、手の牌を1枚だけ別の牌に替えたら、AI（Miai）の判断がどう変わるか。
// 替えた牌が配牌から持っていたものなら配牌を、ツモってきたものならそのツモを書き換えた出来事を作り、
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

/** 出来事 upto まで（upto を含む）を見た後の、席の手の牌（鳴いた牌は除く） */
export function handAt(evs: MjaiEvent[], seat: number, upto: number): HandTile[] {
  let hand: HandTile[] = [];
  const take = (pai: string, tsumogiri = false) => {
    // ツモ切りは最後にツモった牌。手出しは同じ牌（赤も同じ）を先に探し、無ければ赤と普通の五を同じに見る
    let i = tsumogiri ? hand.length - 1 : hand.findIndex((h) => h.pai === pai);
    if (i < 0) i = hand.findIndex((h) => plain(h.pai) === plain(pai));
    if (i >= 0) hand = hand.filter((_, k) => k !== i);
  };
  for (let i = 0; i <= upto && i < evs.length; i++) {
    const e = evs[i];
    if (e.type === 'start_kyoku') hand = ((e.tehais as string[][])[seat] ?? []).map((pai, k) => ({ pai, from: { haipai: k } }));
    if (e.actor !== seat) continue;
    if (e.type === 'tsumo') hand.push({ pai: e.pai ?? '?', from: { at: i } });
    else if (e.type === 'dahai') take(e.pai ?? '', !!e.tsumogiri);
    else if (e.type === 'chi' || e.type === 'pon' || e.type === 'daiminkan' || e.type === 'ankan') for (const c of (e.consumed as string[]) ?? []) take(c);
    else if (e.type === 'kakan') take(e.pai ?? '');
  }
  return hand;
}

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

/** 替える牌の候補（萬子・筒子・索子・字牌の順。赤五も） */
export const ALL_PAI = [
  ...['m', 'p', 's'].flatMap((s) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${n}${s}`)),
  'E', 'S', 'W', 'N', 'P', 'F', 'C', '5mr', '5pr', '5sr',
];

/**
 * 手の牌 index の1枚を to に替えた出来事を作る。替えた後に見える枚数が4枚（赤五は1枚）を超えるときは、理由を返す
 */
export function swapTile(evs: MjaiEvent[], seat: number, upto: number, index: number, to: string): { events: MjaiEvent[] } | { error: string } {
  const hand = handAt(evs, seat, upto);
  const t = hand[index];
  if (!t) return { error: '手の牌が見つかりません' };
  if (t.pai === to) return { error: '同じ牌です' };
  const max = to.endsWith('r') ? 1 : 4;
  // 替える前の牌が同じ種類なら（赤五⇔五）、その1枚は数えない
  const already = seenCount(evs, seat, upto, to) - (plain(t.pai) === plain(to) && !to.endsWith('r') ? 1 : 0);
  if (already + 1 > max) return { error: `${to.endsWith('r') ? '赤五は1枚' : 'その牌は4枚'}までです（もう${already}枚見えています）` };
  const out = evs.map((e) => ({ ...e }));
  if ('haipai' in t.from) {
    const st = out.find((e) => e.type === 'start_kyoku')!;
    st.tehais = (st.tehais as string[][]).map((h, i) => (i === seat ? h.map((p, k) => (k === (t.from as { haipai: number }).haipai ? to : p)) : h));
  } else out[t.from.at] = { ...out[t.from.at], pai: to };
  return { events: out };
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
