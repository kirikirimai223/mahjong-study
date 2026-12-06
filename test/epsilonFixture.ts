import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { EpsilonDoc } from '../src/lib/epsilon';
import type { MiaiResult } from '../src/lib/miai';

// epsilonの解析結果は公開の見本が無いので、実際のMiaiの解析結果（Mjai の出来事と判断）から、
// epsilon-reviewer の文書（protocol/result.ts、format 7）と同じ形を作って読ませる。
// 局面は epsilon と同じく、手牌（ツモ牌を除き並べたもの）・ツモ牌・河・副露を持ち、前の手順との差分で書く
export const miai: MiaiResult = JSON.parse(gunzipSync(readFileSync(new URL('./miai-review.json.gz', import.meta.url))).toString());

type Ev = { type: string; actor?: number; target?: number; pai?: string; consumed?: string[]; tsumogiri?: boolean; [k: string]: unknown };
const HON = ['E', 'S', 'W', 'N', 'P', 'F', 'C'];
const typeOf = (t: string) => (HON.includes(t) ? 27 + HON.indexOf(t) : 'mps'.indexOf(t[1]) * 9 + Number(t[0]) - 1);
const order = (t: string) => typeOf(t) * 2 + (t.length === 3 ? 0 : 1);
const sortTiles = (ts: string[]) => [...ts].sort((a, b) => order(a) - order(b));
/** 打牌の行動 ID（赤は 68〜、ツモ切りは +34） */
function discardId(t: string, tsumogiri: boolean, riichi: boolean) {
  const base = t.length === 3 ? 68 + 'mps'.indexOf(t[1]) + (tsumogiri ? 3 : 0) : typeOf(t) + (tsumogiri ? 34 : 0);
  return base + (riichi ? 294 : 0);
}
function removeTile(arr: string[], t: string) {
  const i = arr.indexOf(t);
  if (i < 0) throw new Error(`no ${t} in ${arr}`);
  arr.splice(i, 1);
}
type Player = { score: number; riichi: boolean; hand: string[]; draw: string | null; river: Record<string, unknown>[]; melds: Record<string, unknown>[]; nuki: number };
type Table = { players: Player[]; dora: string[]; honba: number; kyotaku: number; remaining: number; activeSeat: number };
const clone = (t: Table): Table => JSON.parse(JSON.stringify(t));
function spliceOf<T>(a: T[], b: T[]): unknown[] | undefined {
  const same = (x: T, y: T) => JSON.stringify(x) === JSON.stringify(y);
  if (a.length === b.length && a.every((x, i) => same(x, b[i]))) return undefined;
  let p = 0;
  while (p < a.length && p < b.length && same(a[p], b[p])) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && same(a[a.length - 1 - s], b[b.length - 1 - s])) s++;
  return [p, a.length - p - s, ...b.slice(p, b.length - s)];
}
function diff(a: Table, b: Table) {
  const d: Record<string, unknown> = {};
  const players = b.players.flatMap((q, seat) => {
    const o = a.players[seat];
    const x: Record<string, unknown> = { seat };
    if (o.score !== q.score) x.score = q.score;
    if (o.riichi !== q.riichi) x.riichi = q.riichi;
    if (o.draw !== q.draw) x.draw = q.draw;
    for (const k of ['hand', 'river', 'melds'] as const) { const s = spliceOf(o[k] as unknown[], q[k] as unknown[]); if (s) x[k] = s; }
    return Object.keys(x).length > 1 ? [x] : [];
  });
  if (players.length) d.players = players;
  const dora = spliceOf(a.dora, b.dora);
  if (dora) d.dora = dora;
  for (const k of ['honba', 'kyotaku', 'remaining', 'activeSeat'] as const) if (a[k] !== b[k]) d[k] = b[k];
  return Object.keys(d).length ? d : undefined;
}

/** Miaiの判断（選択肢と確率）を、epsilonの候補の行（[行動 ID, 確率, 牌]）にする。立直は、立直の後の打牌の判断と掛け合わせる */
function candidates(d: MiaiResult['review']['decisions'][number], after: MiaiResult['review']['decisions'][number] | undefined, temperature?: number) {
  const rows: (number | string[])[][] = [];
  let chosen = -1;
  d.options.forEach((o, i) => {
    const e = o.event as Ev;
    const push = (row: (number | string[])[], isChosen: boolean) => { if (isChosen) chosen = rows.length; rows.push(row); };
    const played = i === d.played;
    if (e.type === 'dahai') push([discardId(e.pai!, !!e.tsumogiri, false), o.p], played);
    else if (e.type === 'reach') {
      if (after) after.options.forEach((q, j) => { const x = q.event as Ev; push([discardId(x.pai!, !!x.tsumogiri, true), o.p * q.p], played && j === after.played); });
      else {
        const best = d.options.find((x) => x.event.type === 'dahai')!.event as Ev;
        push([discardId(best.pai!, !!best.tsumogiri, true), o.p], played);
      }
    } else if (e.type === 'chi') push([100, o.p, sortTiles([e.pai!, ...e.consumed!]).sort((a, b) => Number(a[0]) - Number(b[0]))], played);
    else if (e.type === 'pon') push([160, o.p, [e.pai!, ...e.consumed!]], played);
    else if (e.type === 'daiminkan') push([200, o.p, [e.pai!, ...e.consumed!]], played);
    else if (e.type === 'hora') push([e.target === e.actor ? 368 : 369, o.p], played);
    else if (e.type === 'none') push([370, o.p], played);
    else throw new Error(`unknown option ${e.type}`);
  });
  if (temperature != null) {
    // 確率を損失に直す（epsilon は損失 → exp(-損失/温度) で確率に戻す）
    const ls = rows.map((r) => -temperature * Math.log(Math.max(r[1] as number, 1e-12)));
    const min = Math.min(...ls);
    rows.forEach((r, i) => { r[1] = ls[i] - min; });
  }
  return { candidates: rows, ...(chosen >= 0 ? { chosen } : {}) };
}

/** Miaiの解析結果から、epsilonの文書を作る */
export function toEpsilon(res: MiaiResult, temperature?: number): EpsilonDoc {
  const r = res.review;
  const evs = r.events as Ev[];
  const decAt = new Map<number, (typeof r.decisions)[number]>(r.decisions.map((d) => [d.at, d]));
  const rounds: EpsilonDoc['rounds'] = [];
  let pos = 0;
  let t: Table | null = null;
  let steps: unknown[] = [];
  let pendingReach = -1;
  let ki = -1;
  for (let i = 1; i < evs.length; i++) {
    const e = evs[i];
    const a = e.actor ?? -1;
    if (e.type === 'start_kyoku') {
      ki++;
      t = {
        players: (e.tehais as string[][]).map((h, s) => ({ score: (e.scores as number[])[s], riichi: false, hand: sortTiles(h), draw: null, river: [], melds: [], nuki: 0 })),
        dora: [e.dora_marker as string], honba: e.honba as number, kyotaku: e.kyotaku as number, remaining: 70, activeSeat: e.oya as number,
      };
      steps = [{ event: 'start_kyoku' }];
      rounds.push({ roundIndex: ['E', 'S', 'W', 'N'].indexOf(e.bakaze as string) * 4 + (e.kyoku as number) - 1, honba: e.honba as number, dealer: e.oya as number, firstEvent: pos, start: clone(t) as never, steps: steps as never });
      pos++;
      continue;
    }
    if (!t || e.type === 'end_game') continue;
    const prev = clone(t);
    const p = t.players[a];
    let outcome: unknown;
    switch (e.type) {
      case 'tsumo': p.draw = e.pai!; t.remaining--; t.activeSeat = a; break;
      case 'dahai': {
        if (e.tsumogiri) p.draw = null;
        else { removeTile(p.hand, e.pai!); if (p.draw) p.hand = sortTiles([...p.hand, p.draw]); p.draw = null; }
        p.river.push({ tile: e.pai!, ...(e.tsumogiri ? { tsumogiri: true } : {}), ...(pendingReach === a ? { riichi: true } : {}) });
        if (pendingReach === a) { p.riichi = true; pendingReach = -1; }
        break;
      }
      case 'chi': case 'pon': case 'daiminkan': {
        for (const c of e.consumed!) removeTile(p.hand, c);
        const rel = (e.target! - a + 4) % 4; // 3 上家・2 対面・1 下家
        const tiles = [...e.consumed!];
        const ci = rel === 3 ? 0 : rel === 2 ? 1 : tiles.length;
        tiles.splice(ci, 0, e.pai!);
        p.melds.push({ type: e.type.toUpperCase(), tiles, from: e.target, calledIndex: ci, addedIndex: -1 });
        const tr = t.players[e.target!].river;
        tr[tr.length - 1] = { ...tr[tr.length - 1], called: true };
        t.activeSeat = a;
        break;
      }
      case 'reach': pendingReach = a; break;
      case 'reach_accepted': p.score -= 1000; t.kyotaku++; break;
      case 'dora': t.dora.push(e.dora_marker as string); break;
      case 'hora': {
        (e.deltas as number[]).forEach((x, s) => { t!.players[s].score += x; });
        t.kyotaku = 0;
        outcome = { type: 'hora', actor: a, target: e.target, winningTile: e.pai, details: { uraIndicators: e.ura_markers } };
        break;
      }
      case 'end_kyoku': break;
      default: throw new Error(`unknown event ${e.type}`);
    }
    const delta = diff(prev, t);
    steps.push({ event: e.type, ...(a >= 0 ? { actor: a } : {}), ...(delta ? { delta } : {}), ...(outcome ? { outcome } : {}) });
    // 判断は、きっかけのイベントのすぐ後に置く（立直の後の打牌の判断は、立直の判断にまとめた）
    const d = decAt.get(i);
    if (d && e.type !== 'reach') {
      const seat = (d.options.find((o) => o.event.actor != null)!.event as Ev).actor!;
      const after = d.options[d.played].event.type === 'reach' ? decAt.get(r.events.findIndex((x, j) => j > i && x.type === 'reach')) : undefined;
      steps.push({ seat, ...candidates(d, after, temperature) });
    }
    pos++;
    void ki;
  }
  return {
    format: 7, resultId: '01234567-89ab-cdef-0123-456789abcdef', createdAt: '2026-12-01T00:00:00.000Z',
    model: { modelId: 'epsilon-prism-v2', displayName: 'Epsilon-Prism-v2', version: 'prism-v2b v551' },
    record: { source: 'MJAI', names: r.names, finalScores: [0, 0, 0, 0], roundCount: rounds.length },
    ...(temperature != null ? { temperature } : {}),
    rounds,
  };
}

