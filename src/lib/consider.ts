// 検討ノート：2つの打牌を比べる簡易シミュレーション（局収支・半荘の着順）と、AIへの相談文。
//
// 強い麻雀AIで打ち切るのではなく、牌効率（向聴数・受け入れ）と、立直者への危険度の目安で1局を打ち分ける試算。
// ・自分：見えていない牌からツモり、向聴数が下がるように打つ（同じなら孤立した字牌・端の牌から切る）
//   立直者がいて2向聴以上なら降りる（和了はなし、放銃もほぼなし）
// ・他家：立直者は聴牌。ほかの家は巡目と副露の数に応じて聴牌し、聴牌したら一定の割合で和了する
// ・打った牌の放銃率は、立直者の現物・筋・字牌の見え方からの目安
// 同じ試行番号では同じ乱数を使い、2つの候補の差が乱数のぶれで出にくいようにする。
import { kindOf, type Seat, type Tile } from '../core/types';
import type { ReplayFrame } from '../core/replay';
import { agariScore } from '../core/score';
import { countsOf, kind34, shanten, ukeire } from './shanten';

export type Situation = {
  seat: Seat;
  /** 打牌する前の手牌（ツモ牌を含む） */
  hand: Tile[];
  /** 副露・暗槓の数 */
  melds: number;
  /** 副露の牌（ドラを数える） */
  meldTiles: Tile[];
  /** 各家の河（鳴かれた牌も含む）と、立直した位置（立直宣言牌の何枚目か。していなければ -1） */
  rivers: Tile[][];
  riichiAt: number[];
  meldCounts: number[];
  /** 全員の副露のうち、河から鳴いた牌を除いた牌（見えている牌として数える） */
  openTiles: Tile[];
  /** 自分がもう立直しているか */
  riichi: boolean;
  doraIndicators: Tile[];
  /** 局（0＝東1局 … 7＝南4局）・本場・供託（この局面までの立直棒を含む） */
  kyoku: number;
  honba: number;
  kyotaku: number;
  /** この局面での持ち点（立直棒を払った後） */
  scores: number[];
  /** 残りのツモ（山の残り枚数） */
  wall: number;
};

export type Candidate = { tile: Tile; riichi: boolean };
export type Scope = 'kyoku' | 'hanchan';
export type SimResult = {
  trials: number;
  /** 打った直後の向聴数と受け入れ枚数 */
  shanten: number;
  ukeire: number;
  /** この牌が立直者に当たる目安（0〜1） */
  danger: number;
  win: number; dealIn: number; otherWin: number; draw: number;
  /** 自分の局収支の平均（点） */
  delta: number;
  /** 半荘まで打ったときの着順の割合（1〜4着）と平均着順・最終持ち点の平均。scope=hanchan のときだけ */
  ranks?: number[];
  avgRank?: number;
  finalScore?: number;
};

/** 再生の局面から、手番の家の状況を作る */
export function situationOf(frame: ReplayFrame, setup: { kyoku: number; honba: number; kyotaku: number; scores: number[]; doraIndicators: Tile[] }): Situation {
  const s = frame.seat;
  const me = frame.seats[s];
  const riichiCount = frame.seats.filter((x) => x.river.some((r) => r.riichi)).length;
  const scores = setup.scores.map((v, i) => v - (frame.seats[i].river.some((r) => r.riichi) ? 1000 : 0));
  const draws = frame.seats.reduce((n, x) => n + x.river.length + x.melds.filter((m) => m.kind === 'ankan' || m.kind === 'kakan' || m.kind === 'daiminkan').length, 0)
    + (me.drawn !== undefined ? 1 : 0) - frame.seats.reduce((n, x) => n + x.melds.filter((m) => m.kind === 'chi' || m.kind === 'pon' || m.kind === 'daiminkan').length, 0);
  return {
    seat: s,
    hand: [...me.hand, ...(me.drawn !== undefined ? [me.drawn] : [])],
    melds: me.melds.length,
    meldTiles: me.melds.flatMap((m) => m.tiles),
    rivers: frame.seats.map((x) => x.river.map((r) => r.tile)),
    riichiAt: frame.seats.map((x) => x.river.findIndex((r) => r.riichi)),
    meldCounts: frame.seats.map((x) => x.melds.filter((m) => m.kind !== 'ankan').length),
    openTiles: frame.seats.flatMap((x) => x.melds.flatMap((m) => (m.called !== undefined ? m.tiles.slice(1) : m.tiles))),
    riichi: me.riichi,
    doraIndicators: setup.doraIndicators.slice(0, 1),
    kyoku: setup.kyoku,
    honba: setup.honba,
    kyotaku: setup.kyotaku + riichiCount,
    scores,
    wall: Math.max(0, 70 - draws),
  };
}

/** ドラ表示牌 → ドラ（34種） */
export function doraOf(ind: Tile): number {
  const i = kind34(ind);
  if (i >= 27) return i < 31 ? 27 + ((i - 27 + 1) % 4) : 31 + ((i - 31 + 1) % 3);
  return Math.floor(i / 9) * 9 + ((i % 9) + 1) % 9;
}

/** 見えている牌の数（34種）：自分の手牌・全員の河・副露・ドラ表示牌 */
function seenOf(sit: Situation, hand: Tile[]): number[] {
  const c = countsOf(hand);
  for (const r of sit.rivers) for (const t of r) c[kind34(t)]++;
  for (const t of sit.openTiles) c[kind34(t)]++;
  for (const t of sit.doraIndicators) c[kind34(t)]++;
  return c.map((n) => Math.min(4, n));
}

/**
 * 牌 t が、立直した家 o に当たる目安（0〜1）。現物（その家の河、立直後にほかの家が切って通った牌）は0、
 * 筋・字牌の見え方・端かどうかで下げる。実戦の放銃率の目安に近い値を置いている
 */
export function dangerTo(sit: Situation, o: number, t: Tile): number {
  const k = kind34(t);
  const at = sit.riichiAt[o];
  const safe = new Set(sit.rivers[o].map(kind34));
  if (at >= 0) {
    // 立直の後にほかの家が切った牌（おおよそ：各家の河の、立直者の宣言牌の順番以降）
    for (let s = 0; s < 4; s++) if (s !== o) sit.rivers[s].slice(Math.max(0, at)).forEach((x) => safe.add(kind34(x)));
  }
  if (safe.has(k)) return 0;
  if (k >= 27) {
    const seen = seenOf(sit, [])[k] + countsOf(sit.hand)[k];
    return seen >= 3 ? 0.005 : seen === 2 ? 0.02 : 0.05;
  }
  const n = (k % 9) + 1;
  const base = k - (k % 9);
  const has = (m: number) => m >= 1 && m <= 9 && safe.has(base + m - 1);
  // 筋：n-3 と n+3 が現物なら両面には当たらない
  const sujiLo = n <= 3 || has(n - 3);
  const sujiHi = n >= 7 || has(n + 3);
  const terminal = n === 1 || n === 9;
  if (sujiLo && sujiHi) return terminal ? 0.015 : 0.035;
  if (sujiLo || sujiHi) return terminal ? 0.04 : n === 2 || n === 8 ? 0.06 : 0.08;
  return terminal ? 0.06 : n === 2 || n === 8 ? 0.09 : 0.12;
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = <T,>(r: () => number, xs: readonly T[], ws: readonly number[]) => {
  let x = r() * ws.reduce((a, b) => a + b, 0);
  for (let i = 0; i < xs.length; i++) { x -= ws[i]; if (x <= 0) return xs[i]; }
  return xs[xs.length - 1];
};
/** 他家の和了の大きさ（点。子の値。親は1.5倍）。立直・副露していないダマも同じ分布の目安 */
const OTHER_VALUE = [1000, 2000, 3900, 5200, 8000, 12000];
const OTHER_W_RIICHI = [0.05, 0.25, 0.25, 0.15, 0.25, 0.05];
const OTHER_W = [0.25, 0.3, 0.2, 0.1, 0.12, 0.03];

/** 自分の和了の点（役は1翻ある前提。立直・ツモ・ドラ・赤を足す） */
function myValue(sit: Situation, hand14: number[], aka: number, riichi: boolean, tsumo: boolean, from: number, r: () => number): number[] {
  let han = 1;
  if (riichi) han += 1 + (r() < 0.25 ? 1 : 0); // 一発・裏の分をおおまかに
  if (tsumo && sit.melds === 0) han += 1;
  for (const ind of sit.doraIndicators) han += hand14[doraOf(ind)] + sit.meldTiles.filter((t) => kind34(t) === doraOf(ind)).length;
  han += aka;
  const dealer = sit.kyoku % 4;
  return agariScore({ han: Math.min(han, 13), fu: sit.melds ? 30 : 40, winner: sit.seat, from: tsumo ? sit.seat : from, dealer, honba: sit.honba, kyotaku: sit.kyotaku }).deltas;
}

/** 14枚から切る牌（34種）：向聴数が最も小さくなるもの。同じなら孤立した字牌・端の牌・受け入れの少ないものから */
function greedyDiscard(c: number[], melds: number): number {
  let best = -1, bestS = 99, bestScore = -1e9;
  for (let i = 0; i < 34; i++) {
    if (!c[i]) continue;
    c[i]--;
    const s = shanten(c, melds);
    c[i]++;
    if (s > bestS) continue;
    // 孤立度：近くに牌が少ないほど切りやすい
    let near = c[i] - 1;
    if (i < 27) { const b = i - (i % 9); for (const d of [-2, -1, 1, 2]) { const j = i + d; if (j >= b && j < b + 9) near += c[j] * (Math.abs(d) === 1 ? 2 : 1); } } else near *= 2;
    const n = i % 9;
    const edge = i >= 27 ? 2 : n === 0 || n === 8 ? 1 : n === 1 || n === 7 ? 0.5 : 0;
    const score = -near * 3 + edge;
    if (s < bestS || score > bestScore) { bestS = s; bestScore = score; best = i; }
  }
  return best;
}

/** 1つの候補を、trials 回打ち分ける */
export function simulate(sit: Situation, cand: Candidate, opts: { trials: number; scope: Scope; seed?: number }): SimResult {
  const me = sit.seat;
  const dealer = sit.kyoku % 4;
  const after = [...sit.hand];
  const ci = after.findIndex((t) => t === cand.tile);
  after.splice(ci >= 0 ? ci : after.findIndex((t) => kindOf(t) === kindOf(cand.tile)), 1);
  const base = countsOf(after);
  const seen0 = seenOf(sit, after);
  seen0[kind34(cand.tile)] = Math.min(4, seen0[kind34(cand.tile)] + 1);
  const uk = ukeire([...base], sit.melds, seen0);
  const riichiOpp = [0, 1, 2, 3].filter((o) => o !== me && sit.riichiAt[o] >= 0);
  const danger = riichiOpp.reduce((p, o) => 1 - (1 - p) * (1 - dangerTo(sit, o, cand.tile)), 0);
  // 見えていない牌の山（34種で数える。赤は無視）
  const pool: number[] = [];
  for (let i = 0; i < 34; i++) for (let n = 0; n < 4 - seen0[i]; n++) pool.push(i);
  const aka = [...after, ...sit.meldTiles].filter((t) => t >= 51).length;
  const myRiichi = sit.riichi || cand.riichi;
  const turnsLeft = Math.floor(sit.wall / 4);
  const discardsSoFar = sit.rivers[me].length;

  let win = 0, dealIn = 0, otherWin = 0, draw = 0, deltaSum = 0, finalSum = 0;
  const ranks = [0, 0, 0, 0];
  for (let trial = 0; trial < opts.trials; trial++) {
    const r = rng((opts.seed ?? 1) * 100003 + trial);
    const wall = pool.slice();
    for (let i = wall.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [wall[i], wall[j]] = [wall[j], wall[i]]; }
    const hand = base.slice();
    // 他家の聴牌（立直者は聴牌）
    const tenpai = [0, 1, 2, 3].map((o) => o !== me && sit.riichiAt[o] >= 0);
    const deltas = [0, 0, 0, 0];
    let done = false;
    const settle = (d: number[]) => { for (let i = 0; i < 4; i++) deltas[i] += d[i]; done = true; };
    const otherWinValue = (o: number) => {
      const v = pick(r, OTHER_VALUE, sit.riichiAt[o] >= 0 ? OTHER_W_RIICHI : OTHER_W);
      return Math.round((o === dealer ? v * 1.5 : v) / 100) * 100;
    };
    const otherRon = (o: number, from: number) => {
      const v = otherWinValue(o) + sit.honba * 300;
      const d = [0, 0, 0, 0]; d[o] += v + sit.kyotaku * 1000; d[from] -= v;
      settle(d);
    };
    const otherTsumo = (o: number) => {
      const v = otherWinValue(o);
      const d = [0, 0, 0, 0];
      for (let p = 0; p < 4; p++) if (p !== o) { const pay = Math.round((o === dealer ? v / 3 : p === dealer ? v / 2 : v / 4) / 100) * 100 + sit.honba * 100; d[p] -= pay; d[o] += pay; }
      d[o] += sit.kyotaku * 1000;
      settle(d);
    };
    // 1. 候補の牌を打つ：立直者・聴牌者に当たるか
    if (cand.riichi && !sit.riichi) deltas[me] -= 1000;
    for (const o of riichiOpp) {
      if (r() < dangerTo(sit, o, cand.tile)) { otherRon(o, me); dealIn++; break; }
    }
    let myShanten = shanten(hand, sit.melds);
    let waits: number[] = myShanten === 0 ? ukeire(hand.slice(), sit.melds, seen0).kinds : [];
    for (let turn = 0; turn < turnsLeft && !done; turn++) {
      const myTurn = discardsSoFar + turn + 1;
      // 2. 他家の手番（下家から）
      for (let k = 1; k <= 3 && !done; k++) {
        const o = (me + k) % 4;
        if (!tenpai[o]) {
          // 巡目が進むほど、副露が多いほど聴牌しやすい
          const p = Math.min(0.25, 0.015 + 0.006 * myTurn + 0.03 * sit.meldCounts[o]);
          if (r() < p) tenpai[o] = true;
        } else if (r() < 0.055) { otherTsumo(o); otherWin++; break; }
        if (done) break;
        wall.pop();
        // 他家の打牌で自分がロン（聴牌していて、待ちの牌が出る）
        if (myShanten === 0 && waits.length) {
          const left = waits.reduce((n, w) => n + wall.filter((x) => x === w).length, 0);
          const pRon = (left / Math.max(20, wall.length)) * (myRiichi ? 0.25 : 0.35);
          if (r() < pRon) {
            const ron = waits[Math.floor(r() * waits.length)];
            hand[ron]++;
            settle(myValue(sit, hand, aka, myRiichi, false, o, r)); win++;
            break;
          }
        }
        // 他家どうしの放銃（聴牌者が他家から和了）
        if (tenpai[o] === false) {
          const others = [0, 1, 2, 3].filter((x) => x !== me && x !== o && tenpai[x]);
          if (others.length && r() < 0.03 * others.length) { const w = others[Math.floor(r() * others.length)]; otherRon(w, o); otherWin++; break; }
        }
      }
      if (done) break;
      // 3. 自分の手番：ツモって和了か、打牌
      const t = wall.pop();
      if (t === undefined) break;
      hand[t]++;
      if (shanten(hand, sit.melds) === -1) { settle(myValue(sit, hand, aka, myRiichi, true, me, r)); win++; break; }
      const opponentsTenpai = [0, 1, 2, 3].filter((o) => o !== me && tenpai[o]);
      const fold = !myRiichi && riichiOpp.length > 0 && myShanten >= 2;
      let cut: number;
      if (myRiichi) cut = t;
      else if (fold) cut = t; // 降り：現物を切る扱い（放銃はほぼなし）
      else cut = greedyDiscard(hand, sit.melds);
      hand[cut]--;
      myShanten = shanten(hand, sit.melds);
      if (myShanten === 0) waits = ukeire(hand.slice(), sit.melds, seen0).kinds;
      // 打った牌が聴牌者に当たるか（押している間は立直者1人あたり約5%、ダマの聴牌者は約2%。降りていれば0.5%）
      for (const o of opponentsTenpai) {
        if (r() < (fold ? 0.005 : sit.riichiAt[o] >= 0 ? 0.05 : 0.02)) { otherRon(o, me); dealIn++; break; }
      }
    }
    if (!done) {
      // 流局：聴牌料
      draw++;
      const ten = [0, 1, 2, 3].map((o) => (o === me ? myShanten === 0 : tenpai[o]));
      const n = ten.filter(Boolean).length;
      if (n > 0 && n < 4) for (let p = 0; p < 4; p++) deltas[p] += ten[p] ? 3000 / n : -3000 / (4 - n);
    }
    deltaSum += deltas[me];
    if (opts.scope === 'hanchan') {
      const sc = sit.scores.map((v, i) => v + deltas[i]);
      // 親の連荘は見ず、残りの局を目安の分布で打つ
      for (let k = sit.kyoku + 1; k <= 7; k++) restRound(sc, k % 4, r);
      const order = [0, 1, 2, 3].sort((a, b) => sc[b] - sc[a] || a - b);
      ranks[order.indexOf(me)]++;
      finalSum += sc[me];
    }
  }
  const n = opts.trials;
  const res: SimResult = {
    trials: n, shanten: uk.shanten, ukeire: uk.count, danger,
    win: win / n, dealIn: dealIn / n, otherWin: otherWin / n, draw: draw / n, delta: deltaSum / n,
  };
  if (opts.scope === 'hanchan') {
    res.ranks = ranks.map((x) => x / n);
    res.avgRank = ranks.reduce((a, x, i) => a + x * (i + 1), 0) / n;
    res.finalScore = finalSum / n;
  }
  return res;
}

/** 残りの1局を目安の分布で打つ（流局15%、和了は誰でも同じくらい・親は少し多め、ツモ35%） */
function restRound(sc: number[], dealer: number, r: () => number) {
  if (r() < 0.15) return;
  const w = pick(r, [0, 1, 2, 3], [0, 1, 2, 3].map((p) => (p === dealer ? 1.3 : 1)));
  const v0 = pick(r, OTHER_VALUE, OTHER_W);
  const v = w === dealer ? v0 * 1.5 : v0;
  if (r() < 0.35) {
    for (let p = 0; p < 4; p++) if (p !== w) { const pay = w === dealer ? v / 3 : p === dealer ? v / 2 : v / 4; sc[p] -= pay; sc[w] += pay; }
  } else {
    const from = pick(r, [0, 1, 2, 3].filter((p) => p !== w), [1, 1, 1]);
    sc[from] -= v; sc[w] += v;
  }
}

// ---------------- AIへの相談 ----------------

/** 牌の並びを 123m456p11z の形に（赤五は 0） */
export function tilesText(ts: readonly Tile[]): string {
  const groups: Record<string, string[]> = { m: [], p: [], s: [], z: [] };
  for (const t of [...ts].sort((a, b) => kindOf(a) - kindOf(b) || a - b)) {
    if (t >= 51) groups['mps'[t - 51]].push('0');
    else if (t >= 41) groups.z.push(String(t - 40));
    else groups['mps'[Math.floor(t / 10) - 1]].push(String(t % 10));
  }
  return (['m', 'p', 's', 'z'] as const).map((k) => (groups[k].length ? groups[k].join('') + k : '')).join('');
}
export const tileText = (t: Tile) => tilesText([t]);

const WIND = ['東', '南', '西', '北'];
export type AiEval = { type: string; a: number | null; b: number | null; lossA: number | null; lossB: number | null; unit: string | null };
export type ConsultInput = {
  sit: Situation;
  names: string[];
  a: Candidate; b: Candidate;
  ai: AiEval[];
  sim: { a: SimResult; b: SimResult; scope: Scope } | null;
  reason: string;
  /** もしもで変えた内容（無ければ空） */
  changed: string;
};

const pct = (p: number | null | undefined) => (p == null ? '―' : `${(p * 100).toFixed(1)}%`);
const candText = (c: Candidate) => `${tileText(c.tile)}${c.riichi ? '（立直）' : ''}`;

/** 相談の本文（局面・2候補・AIの評価・試算・本人の考え）。アプリ内の相談でも、Claude のアプリに貼るときも同じもの */
export function consultPrompt(x: ConsultInput): string {
  const { sit, names } = x;
  const round = `${sit.kyoku < 4 ? '東' : '南'}${(sit.kyoku % 4) + 1}局 ${sit.honba}本場 供託${sit.kyotaku}本`;
  const seatLine = (s: number) => {
    const wind = WIND[(s - (sit.kyoku % 4) + 4) % 4];
    const who = s === sit.seat ? '（本人）' : '';
    const river = sit.rivers[s].map((t, i) => tileText(t) + (i === sit.riichiAt[s] ? '(立直)' : '')).join(' ');
    return `- ${wind}家 ${names[s]}${who} ${sit.scores[s]}点 / 副露${sit.meldCounts[s]} / 河: ${river || 'なし'}`;
  };
  const lines = [
    'あなたは日本の4人打ちリーチ麻雀の上級者で、勉強会の検討相手です。下の局面について、本人の考えがどれくらい妥当か一緒に検討してください。',
    '',
    `## 局面（${round}・山の残り約${sit.wall}枚）`,
    `ドラ表示牌: ${sit.doraIndicators.map(tileText).join(' ')}`,
    ...[0, 1, 2, 3].map(seatLine),
    `本人の手牌（打牌前、ツモ含む）: ${tilesText(sit.hand)}${sit.meldTiles.length ? ` / 副露: ${tilesText(sit.meldTiles)}` : ''}${sit.riichi ? ' / 立直中' : ''}`,
    x.changed ? `※元の牌譜から「もしも」で変えた局面です: ${x.changed}` : '',
    '牌の書き方: 1m〜9m=萬子, 1p〜9p=筒子, 1s〜9s=索子, 0=赤五, 1z〜7z=東南西北白發中',
    '',
    '## 比べる2つの打牌',
    `A: ${candText(x.a)}`,
    `B: ${candText(x.b)}`,
  ];
  if (x.ai.length) {
    lines.push('', '## 麻雀AIの評価（元の局面）', ...x.ai.map((e) => `- ${e.type}: A ${pct(e.a)} / B ${pct(e.b)}${e.lossA != null || e.lossB != null ? `（予測損失 A ${e.lossA?.toFixed(2) ?? '―'} / B ${e.lossB?.toFixed(2) ?? '―'} ${e.unit ?? ''}）` : ''}`));
  }
  if (x.sim) {
    const s = x.sim;
    const row = (name: string, r: SimResult) => `- ${name}: 打牌後${r.shanten <= 0 ? '聴牌' : `${r.shanten}向聴`}・受け入れ${r.ukeire}枚 / 和了${pct(r.win)} 放銃${pct(r.dealIn)} 他家和了${pct(r.otherWin)} 流局${pct(r.draw)} / 局収支${Math.round(r.delta)}点${r.avgRank ? ` / 平均着順${r.avgRank.toFixed(2)}` : ''}`;
    lines.push('', `## アプリの簡易シミュレーション（${s.a.trials}回・${s.scope === 'hanchan' ? '半荘終了まで' : 'この局だけ'}）`,
      '牌効率と危険度の目安で打ち分けた粗い試算で、強いAIの読みではありません。', row('A', s.a), row('B', s.b));
  }
  lines.push('', '## 本人の考え', x.reason.trim() || '（まだ書いていません。2つの打牌の違いを説明してください）', '',
    '## お願い',
    '1. 本人の考えのうち、正しい点と見落としている点を具体的に（牌の枚数・待ち・危険度・点数状況など）。',
    '2. A と B のどちらが良いか、どれくらいの差か（AIの評価と試算も踏まえて。試算は粗いので鵜呑みにしない）。',
    '3. 局面がどう違えば（点数・巡目・他家の動き・手牌）判断が入れ替わるか。',
    '日本語で、見出しと箇条書きを使い、400〜700字程度で答えてください。');
  return lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
}

/** アプリ内で Claude に相談する（サーバーの ANTHROPIC_API_KEY が要る） */
export async function askClaude(prompt: string): Promise<string> {
  const { supabase } = await import('./supabase');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('ログインし直してから使ってください');
  let res: Response;
  try {
    res = await fetch('/api/consult', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` }, body: JSON.stringify({ prompt }) });
  } catch { throw new Error('サーバーに接続できませんでした'); }
  const body = await res.json().catch(() => ({})) as { text?: string; error?: string };
  if (!res.ok || !body.text) throw new Error(body.error ?? `相談できませんでした（${res.status}）`);
  return body.text;
}
