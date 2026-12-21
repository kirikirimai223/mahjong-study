// 麻雀AI pxr-mahjong（https://github.com/ShintaroMinami/pxr-mahjong、南 慎太朗さん。コードは MIT、重みは CC BY-NC 4.0）の結果を、jandemy の解析の形にする。
// pxr が出すのは、行動121種類の確率（推奨度）と、ほかの家の聴牌率・待ちの見積もり。期待値（pt）と和了率は無い。
// Miai の解析結果と同じ形（MiaiReview）にしてから extractMiai を通すので、鳴き・立直・槓の分け方は Miai と同じになる（悪手の線は Miai の1%ではなく、ほかのAIと同じ5%）
import { extractMiai, type MiaiReview } from './miai';
import type { NagaOther, NagaSummary } from './naga';
import { plain } from './gokujan';
import type { MjaiEvent } from './mikiri';

export const PXR_TYPE = 'pxr・jandemy';

export type PxrMove = { type: string; pai?: string; tsumogiri?: boolean; consumed?: string[] };
/** 1つの判断。event：局の出来事の番号（自分の手番なら実際にした行動、ほかの家の打牌への判断ならその打牌） */
export type PxrDecision = { event: number; kind: string; legal: PxrMove[]; move: PxrMove };
/** p：行動121種類の確率。ten：下家・対面・上家の聴牌率。wait：その家が聴牌しているときに、牌34種が待ちである確率（3×34） */
export type PxrOutput = { p: ArrayLike<number>; ten: ArrayLike<number>; wait: ArrayLike<number> };

const KINDS = ['m', 'p', 's'].flatMap((s) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${n}${s}`)).concat(['E', 'S', 'W', 'N', 'P', 'F', 'C']);
const RED = ['5mr', '5pr', '5sr'];
const kindOf = (pai: string) => KINDS.indexOf(plain(pai));
/** 牌 → 0〜36（34〜36 は赤五） */
const slotOf = (pai: string) => (RED.includes(pai) ? 34 + RED.indexOf(pai) : KINDS.indexOf(pai));

/** 選べる行動 → pxr の行動の番号（0〜120） */
export function pxrIndex(m: PxrMove, react: boolean): number {
  const used = m.consumed ?? [];
  const red = used.some((x) => RED.includes(x)) ? 1 : 0;
  switch (m.type) {
    case 'dahai': return slotOf(m.pai!);
    case 'reach': return 37 + slotOf(m.pai!);
    case 'ankan': return 74 + kindOf(used[0]);
    case 'kakan': return 74 + kindOf(m.pai!);
    case 'hora': return react ? 111 : 108;
    case 'ryukyoku': return 109;
    case 'none': return 110;
    case 'daiminkan': return 112;
    case 'chi': return 113 + 2 * used.filter((x) => kindOf(x) < kindOf(m.pai!)).length + red;
    case 'pon': return 119 + red;
    default: throw new Error(`pxr の知らない行動です: ${m.type}`);
  }
}

const same = (a: PxrMove, b: PxrMove) =>
  a.type === b.type && a.pai === b.pai && !!a.tsumogiri === !!b.tsumogiri && (a.consumed ?? []).join() === (b.consumed ?? []).join();

type Option = MiaiReview['decisions'][number]['options'][number];
const byP = (a: Option, b: Option) => b.p - a.p;

/** 判断ごとの選択肢（確率の高い順）にする。at は Miai と同じく、判断した時点の出来事（自分のツモ・鳴き、ほかの家の打牌・加槓）の番号 */
export function pxrReview(evs: MjaiEvent[], ds: PxrDecision[], outs: PxrOutput[], seat: number, names: string[]): MiaiReview {
  const decisions: MiaiReview['decisions'] = [];
  ds.forEach((d, i) => {
    const react = d.kind === 'react';
    const at = react ? d.event : decidedAt(evs, d.event, seat);
    if (at < 0) return;
    // 同じ牌の手出しとツモ切りは pxr では1つの行動なので、実際にした方（無ければ先にある方）に確率を付ける
    const moves = new Map<number, PxrMove>();
    for (const m of d.legal) { const k = pxrIndex(m, react); if (!moves.has(k) || same(m, d.move)) moves.set(k, m); }
    const opts: Option[] = [];
    const after: Option[] = [];
    for (const [k, m] of moves) {
      const p = outs[i].p[k];
      if (m.type === 'reach') after.push({ event: { type: 'dahai', actor: seat, pai: m.pai, tsumogiri: m.tsumogiri }, p });
      else opts.push({ event: { ...m, actor: seat }, p });
    }
    const reachP = after.reduce((s, o) => s + o.p, 0);
    if (after.length) opts.push({ event: { type: 'reach', actor: seat }, p: reachP });
    opts.sort(byP);
    const reach = d.move.type === 'reach';
    const played = opts.findIndex((o) => (reach ? o.event.type === 'reach' : same(o.event as PxrMove, d.move)));
    if (played < 0) return;
    decisions.push({ at, played, options: opts });
    if (!reach) return;
    // 立直したなら、宣言牌の判断（立直の中での割合）を分けて置く
    const cut = after.map((o) => ({ ...o, p: reachP > 0 ? o.p / reachP : 1 / after.length })).sort(byP);
    decisions.push({ at: d.event, played: cut.findIndex((o) => o.event.pai === d.move.pai), options: cut });
  });
  return { names, seat, bot_name: 'pxr', events: evs, results: [], decisions };
}

/** 自分の手番の行動（出来事 event）を決めた時点：その前の、自分の最後のツモ・チー・ポン */
function decidedAt(evs: MjaiEvent[], event: number, seat: number): number {
  for (let i = event - 1; i >= 0; i--) if (evs[i].actor === seat && ['tsumo', 'chi', 'pon'].includes(evs[i].type)) return i;
  return -1;
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
/** ほかの家の聴牌率と、放銃の危険度。危険度は、いちばん待ちになりやすい牌を 1 とした値に聴牌率を掛ける（NAGA と同じく、聴牌していなさそうな家の値は 0 に近くなる） */
export function pxrOthers(o: PxrOutput, seat: number): NagaOther[] {
  return [0, 1, 2].map((j) => {
    const w = Array.from({ length: 34 }, (_, k) => o.wait[j * 34 + k]);
    const max = Math.max(...w);
    const danger: Record<string, number> = {};
    w.forEach((v, k) => { const r = max > 0 ? round3(v / max * o.ten[j]) : 0; if (r >= 0.001) danger[KINDS[k]] = r; });
    return { seat: (seat + 1 + j) % 4, tenpai: round3(o.ten[j]), danger, by: 'pxr' as const };
  });
}

/** 解析結果の名前（同じ局・同じ席なら同じ名前） */
function reportId(evs: MjaiEvent[], seat: number): string {
  const s = JSON.stringify([seat, evs.filter((e) => e.type === 'dahai' || e.type === 'start_kyoku').map((e) => (e.type === 'dahai' ? `${e.actor}${e.pai}` : `${e.bakaze}${e.kyoku}-${e.honba}`))]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return `pxr:jd-${h.toString(16).padStart(8, '0')}`;
}

/** 1局分の結果を、局ごとの判断（NAGAと同じ形）にする */
export function pxrSummary(evs: MjaiEvent[], ds: PxrDecision[], outs: PxrOutput[], seat: number, names: string[]): NagaSummary {
  const sum = extractMiai({ id: '', review: pxrReview(evs, ds, outs, seat, names) });
  const others = new Map<number, NagaOther[]>();
  ds.forEach((d, i) => {
    if (d.kind === 'react') return;
    const n = evs.slice(0, d.event).filter((e) => e.type === 'dahai' && e.actor === seat).length;
    others.set(n, pxrOthers(outs[i], seat));
  });
  for (const k of sum.kyokus) {
    // Miai のサイトに合わせた数え方と悪手の印は、Miai だけのもの
    delete k.tally;
    for (const c of k.calls ?? []) delete c.bad;
    for (const d of k.decisions) { delete d.bad; const o = others.get(d.discardIndex); if (o) d.others = o; }
  }
  return { reportId: reportId(evs, seat), types: [PXR_TYPE], kyokus: sum.kyokus };
}
