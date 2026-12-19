import { describe, expect, it } from 'vitest';
import { countsOf, shanten, ukeire } from '../src/lib/shanten';
import { consultPrompt, dangerTo, doraOf, simulate, situationOf, tilesText, type Situation } from '../src/lib/consider';
import type { ReplayFrame, ReplaySeat } from '../src/core/replay';

// 牌の書き方：123m → [11,12,13]
function T(s: string): number[] {
  const out: number[] = [];
  for (const m of s.matchAll(/(\d+)([mpsz])/g)) for (const d of m[1]) {
    const n = Number(d);
    if (m[2] === 'z') out.push(40 + n);
    else out.push(n === 0 ? 50 + 'mps'.indexOf(m[2]) + 1 : ('mps'.indexOf(m[2]) + 1) * 10 + n);
  }
  return out;
}

describe('向聴数', () => {
  it('和了形・聴牌・一向聴', () => {
    expect(shanten(countsOf(T('123m456p789s11z222m')))).toBe(-1);
    expect(shanten(countsOf(T('123m456p789s11z22m')))).toBe(0);
    expect(shanten(countsOf(T('123m456p78s11z2259m')))).toBe(1);
  });
  it('七対子・国士', () => {
    expect(shanten(countsOf(T('1122m3344p5566s7z')))).toBe(0);
    expect(shanten(countsOf(T('19m19p19s1234567z')))).toBe(0);
  });
  it('副露があれば面子の数を引く', () => {
    expect(shanten(countsOf(T('456p789s11z22m')), 1)).toBe(0);
  });
  it('受け入れ：両面の聴牌は2種、手の内の1枚を引いて7枚', () => {
    const c = countsOf(T('123m456p789s11z23m'));
    const u = ukeire(c, 0, c.slice());
    expect(u.shanten).toBe(0);
    expect(u.count).toBe(7);
  });
});

const base = (): Situation => ({
  seat: 0, hand: T('123m456p78s11z2259m'), melds: 0, meldTiles: [], openTiles: [],
  rivers: [T('9p'), T('1z3z'), T('5z6z'), T('4s7z')], riichiAt: [-1, -1, -1, 1], meldCounts: [0, 0, 0, 0],
  riichi: false, doraIndicators: T('1p'), kyoku: 4, honba: 0, kyotaku: 1, scores: [25000, 25000, 25000, 24000], wall: 50,
});

describe('局面の取り出し', () => {
  it('めくれているドラ表示牌を全部使い、立直棒と残りの山を数える', () => {
    const seat = (river: ReplaySeat['river'], drawn?: number): ReplaySeat => ({ hand: T('123m456p78s11z225m'), drawn, river, melds: [], riichi: river.some((r) => r.riichi) });
    const d = (tile: number, riichi = false) => ({ tile, tsumogiri: false, riichi, called: false });
    const frame: ReplayFrame = { seat: 0, discardIndex: 1, tile: 19, tsumogiri: true, riichi: false, seats: [seat([d(41)], 19), seat([d(42)]), seat([d(43)]), seat([d(44, true)])] };
    const s = situationOf(frame, { kyoku: 0, honba: 0, kyotaku: 0, scores: [25000, 25000, 25000, 25000], doraIndicators: [11, 22] });
    expect(s.doraIndicators).toEqual([11, 22]);
    expect(s.hand).toHaveLength(14);
    expect(s.scores).toEqual([25000, 25000, 25000, 24000]);
    expect(s.kyotaku).toBe(1);
    expect(s.wall).toBe(65);
  });
});

describe('簡易シミュレーション', () => {
  it('ドラ：表示牌の次', () => {
    expect(doraOf(19)).toBe(0); // 9m → 1m
    expect(doraOf(44)).toBe(27); // 北 → 東
    expect(doraOf(47)).toBe(31); // 中 → 白
  });
  it('危険度：現物は0、無筋の真ん中は高い', () => {
    const s = base();
    expect(dangerTo(s, 3, 34)).toBe(0); // 4s は現物
    expect(dangerTo(s, 3, 37)).toBeLessThan(dangerTo(s, 3, 15)); // 7s（筋）< 5m（無筋）
  });
  it('割合の合計は1、同じ種なら同じ結果、聴牌を崩さない方が和了率が高い', () => {
    const s = base();
    const keep = simulate(s, { tile: 19, riichi: false }, { trials: 300, scope: 'kyoku' });
    const bad = simulate(s, { tile: 12, riichi: false }, { trials: 300, scope: 'kyoku' });
    expect(keep.win + keep.dealIn + keep.otherWin + keep.draw).toBeCloseTo(1, 5);
    expect(keep.win).toBeGreaterThan(bad.win);
    expect(simulate(s, { tile: 19, riichi: false }, { trials: 300, scope: 'kyoku' })).toEqual(keep);
  });
  it('半荘まで：着順の割合の合計は1', () => {
    const r = simulate(base(), { tile: 19, riichi: false }, { trials: 200, scope: 'hanchan' });
    expect(r.ranks!.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 5);
    expect(r.avgRank).toBeGreaterThanOrEqual(1);
  });
  it('1000回でも速い', () => {
    const t0 = performance.now();
    simulate(base(), { tile: 19, riichi: false }, { trials: 1000, scope: 'hanchan' });
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

describe('相談の文', () => {
  it('局面・候補・考えが入る', () => {
    expect(tilesText(T('0m5m1z'))).toBe('50m1z');
    const p = consultPrompt({ sit: base(), names: ['A', 'B', 'C', 'D'], a: { tile: 19, riichi: false }, b: { tile: 12, riichi: false }, ai: [], sim: null, reason: '下家が怖いので', changed: '' });
    expect(p).toContain('南1局');
    expect(p).toContain('A: 9m');
    expect(p).toContain('下家が怖いので');
  });
});
