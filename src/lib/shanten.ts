// 向聴数と受け入れ（検討ノートの簡易シミュレーション用）。牌は 34 種の番号（0〜8 萬、9〜17 筒、18〜26 索、27〜33 字）で数える
import { kindOf, type Tile } from '../core/types';

/** アプリの牌の番号（11〜47、赤五 51〜53）→ 34 種の番号 */
export function kind34(t: Tile): number {
  const k = kindOf(t);
  if (k >= 41) return 27 + (k - 41);
  return (Math.floor(k / 10) - 1) * 9 + (k % 10) - 1;
}
/** 34 種の番号 → アプリの牌の番号（五は黒） */
export const tileOf34 = (i: number): Tile => (i >= 27 ? 41 + (i - 27) : (Math.floor(i / 9) + 1) * 10 + (i % 9) + 1);

export function countsOf(tiles: readonly Tile[]): number[] {
  const c = new Array(34).fill(0);
  for (const t of tiles) c[kind34(t)]++;
  return c;
}

/** 面子・塔子（対子を含む）の組み合わせ。h＝雀頭を1つ取ったか */
type Opt = { m: number; t: number };
type SuitOpts = { noHead: Opt[]; head: Opt[] };

const suitMemo = new Map<string, SuitOpts>();
/** 1色（9種）の数から、取り出せる面子・塔子の組み合わせ（雀頭なし／ありの2通り）を全部 */
function suitOpts(c: number[]): SuitOpts {
  const key = c.join('');
  const hit = suitMemo.get(key);
  if (hit) return hit;
  const noHead = new Map<string, Opt>();
  const head = new Map<string, Opt>();
  const add = (map: Map<string, Opt>, o: Opt) => { map.set(`${o.m},${o.t}`, o); };
  const rec = (i: number, m: number, t: number, h: boolean) => {
    while (i < 9 && c[i] === 0) i++;
    if (i >= 9) { add(h ? head : noHead, { m, t }); return; }
    if (c[i] >= 3) { c[i] -= 3; rec(i, m + 1, t, h); c[i] += 3; }
    if (i <= 6 && c[i + 1] && c[i + 2]) { c[i]--; c[i + 1]--; c[i + 2]--; rec(i, m + 1, t, h); c[i]++; c[i + 1]++; c[i + 2]++; }
    if (c[i] >= 2) {
      c[i] -= 2;
      if (!h) rec(i, m, t, true);
      rec(i, m, t + 1, h);
      c[i] += 2;
    }
    if (i <= 7 && c[i + 1]) { c[i]--; c[i + 1]--; rec(i, m, t + 1, h); c[i]++; c[i + 1]++; }
    if (i <= 6 && c[i + 2]) { c[i]--; c[i + 2]--; rec(i, m, t + 1, h); c[i]++; c[i + 2]++; }
    // この牌は浮き牌にする
    c[i]--; rec(i, m, t, h); c[i]++;
  };
  rec(0, 0, 0, false);
  const prune = (map: Map<string, Opt>) => {
    const all = [...map.values()];
    return all.filter((o) => !all.some((p) => p !== o && p.m >= o.m && p.m + p.t >= o.m + o.t && (p.m > o.m || p.t > o.t)));
  };
  const r = { noHead: prune(noHead), head: prune(head) };
  if (suitMemo.size > 50000) suitMemo.clear();
  suitMemo.set(key, r);
  return r;
}

function honorOpts(c: number[]): SuitOpts {
  let m = 0, t = 0, pairs = 0;
  for (let i = 27; i < 34; i++) { if (c[i] >= 3) m++; else if (c[i] === 2) { t++; pairs++; } }
  // 雀頭を取るなら、対子を1つ雀頭に（刻子を崩して雀頭にするのは損なので考えない。ただし対子が無いときは刻子から）
  const head: Opt[] = [];
  if (pairs) head.push({ m, t: t - 1 });
  else if (m) head.push({ m: m - 1, t: 0 + t });
  return { noHead: [{ m, t }], head };
}

/** 通常形の向聴数。melds＝副露・暗槓の数 */
export function normalShanten(c: number[], melds = 0): number {
  const groups = [suitOpts(c.slice(0, 9)), suitOpts(c.slice(9, 18)), suitOpts(c.slice(18, 27)), honorOpts(c)];
  let best = 8;
  const rec = (g: number, m: number, t: number, h: boolean) => {
    if (g === 4) {
      const mm = m + melds;
      const tt = Math.min(t, 4 - mm);
      best = Math.min(best, 8 - 2 * mm - tt - (h ? 1 : 0));
      return;
    }
    for (const o of groups[g].noHead) rec(g + 1, m + o.m, t + o.t, h);
    if (!h) for (const o of groups[g].head) rec(g + 1, m + o.m, t + o.t, true);
  };
  rec(0, 0, 0, false);
  return best;
}
export function chiitoiShanten(c: number[]): number {
  let pairs = 0, kinds = 0;
  for (const n of c) { if (n >= 2) pairs++; if (n >= 1) kinds++; }
  return 6 - pairs + Math.max(0, 7 - kinds);
}
const YAO = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
export function kokushiShanten(c: number[]): number {
  let kinds = 0, pair = 0;
  for (const i of YAO) { if (c[i]) kinds++; if (c[i] >= 2) pair = 1; }
  return 13 - kinds - pair;
}
/** 向聴数（-1＝和了形）。副露があるときは通常形だけ */
export function shanten(c: number[], melds = 0): number {
  const n = normalShanten(c, melds);
  if (melds > 0) return n;
  return Math.min(n, chiitoiShanten(c), kokushiShanten(c));
}

/**
 * 受け入れ：手牌（3n+1 枚）に1枚足すと向聴数が下がる牌の種類と、見えていない残り枚数。
 * seen＝見えている牌の数（自分の手牌を含む）
 */
export function ukeire(c: number[], melds: number, seen: number[]): { kinds: number[]; count: number; shanten: number } {
  const s0 = shanten(c, melds);
  const kinds: number[] = [];
  let count = 0;
  for (let i = 0; i < 34; i++) {
    if (c[i] >= 4) continue;
    c[i]++;
    const s = shanten(c, melds);
    c[i]--;
    if (s < s0) { kinds.push(i); count += Math.max(0, 4 - seen[i]); }
  }
  return { kinds, count, shanten: s0 };
}
