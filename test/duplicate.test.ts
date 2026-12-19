import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { buildProblems, canRiichi, handOf, maskFrame, MIN_STEPS, nextStep, orderProblems, scoreOf, type DupAnswers, type DupProblem } from '../src/lib/duplicate';
import { extractMiai, miaiTenhou, type MiaiResult } from '../src/lib/miai';
import { mjaiTile } from '../src/lib/naga';
import type { ReplayFrame, ReplaySeat } from '../src/core/replay';
import type { StatInput, StoredAi } from '../src/lib/playerStats';

const res: MiaiResult = JSON.parse(gunzipSync(readFileSync(new URL('./miai-review.json.gz', import.meta.url))).toString());
const game = miaiTenhou(res.review);
const sum = extractMiai(res);
const inputs: StatInput[] = game.log.map((round, i) => {
  const r = round as [number[]];
  const k = sum.kyokus.find((x) => x.kyoku === r[0][0] && x.honba === r[0][1]);
  return { roundId: `r${i}`, gameId: 'g', json: { ...game, log: [round] }, unknownHands: [], ai: k ? [{ reportId: sum.reportId, types: sum.types, kyoku: k }] : [] };
});
const ps = buildProblems(inputs);
const p = ps[0];
const real = (x: DupProblem): DupAnswers => Object.fromEntries(x.steps.map((s) => [s.frame.discardIndex, { tile: s.frame.tile, riichi: s.frame.riichi }]));

describe('デュプリケート練習', () => {
  it('その席の立直前の打牌を、順番に全部出す', () => {
    expect(ps.length).toBeGreaterThan(0);
    for (const x of ps) {
      expect(x.steps.length).toBeGreaterThanOrEqual(MIN_STEPS);
      expect(x.steps.map((s) => s.frame.discardIndex)).toEqual(x.steps.map((_, i) => i));
      for (const s of x.steps) {
        expect(s.frame.seat).toBe(x.seat);
        expect(s.frame.seats[x.seat].riichi).toBe(false);
        expect(handOf(s.frame).length % 3).toBe(2);
        expect(s.dora.length).toBeGreaterThan(0);
      }
    }
  });
  it('手牌が仮の席と、三人打ちは出さない', () => {
    const hidden = buildProblems(inputs.map((x) => ({ ...x, unknownHands: [p.seat] })));
    expect(hidden.some((x) => x.seat === p.seat)).toBe(false);
    expect(buildProblems(inputs.map((x) => ({ ...x, json: { ...x.json, rule: { disp: '三鳳南喰赤', aka: 1 } } })))).toEqual([]);
  });
  it('難しさは2つ以上のAIにかけた局だけ', () => {
    expect(ps.every((x) => x.difficulty === null)).toBe(true);
    const two = buildProblems(inputs.map((x) => ({ ...x, ai: x.ai.flatMap((a): StoredAi[] => [a, { ...a, reportId: 'gokujan:t' }]) })));
    expect(two.some((x) => x.difficulty !== null)).toBe(true);
  });
  it('解いている間の局面には、実際の打牌も誰の手牌も入らない', () => {
    const f = p.steps[p.steps.length - 1].frame;
    const m = maskFrame(f);
    expect(m.tile).toBe(-1);
    expect(m.riichi || m.tsumogiri || 'beforeKan' in m).toBe(false);
    expect(m.seats.every((s) => s.hand.length === 0 && s.drawn === undefined)).toBe(true);
    expect(m.seats.map((s) => s.river)).toEqual(f.seats.map((s) => s.river));
  });
  it('門前で切ると聴牌になる牌だけ立直できる。鳴いている・点が足りない・山が少ないときはできない', () => {
    // 123m 456p 789s 東東 23m ＋ ツモ9p
    const empty: ReplaySeat = { hand: [], river: [], melds: [], riichi: false };
    const me: ReplaySeat = { ...empty, hand: [11, 12, 12, 13, 13, 24, 25, 26, 37, 38, 39, 41, 41], drawn: 29 };
    const frame = (s: ReplaySeat, o: ReplaySeat = empty): ReplayFrame => ({ seat: 0, discardIndex: 0, tile: 29, tsumogiri: true, riichi: false, seats: [s, o, o, o] });
    const q = { ...p, seat: 0, setup: { ...p.setup, scores: [25000, 25000, 25000, 25000] } };
    expect(canRiichi(q, frame(me), 29)).toBe(true);
    expect(canRiichi(q, frame(me), 37)).toBe(false);
    expect(canRiichi(q, frame(me), 33)).toBe(false); // 手に無い牌
    expect(canRiichi({ ...q, setup: { ...q.setup, scores: [900, 25000, 25000, 25000] } }, frame(me), 29)).toBe(false);
    const pon: ReplaySeat = { ...me, hand: me.hand.slice(0, 5).concat(37, 38, 39, 41, 41), melds: [{ kind: 'pon', tiles: [47, 47, 47], called: 47, from: 1 }] };
    expect(canRiichi(q, frame(pon), 29)).toBe(false);
    const ankan: ReplaySeat = { ...pon, melds: [{ kind: 'ankan', tiles: [47, 47, 47, 47] }] };
    expect(canRiichi(q, frame(ankan), 29)).toBe(true);
    const river = Array.from({ length: 22 }, () => ({ tile: 45, tsumogiri: true, riichi: false, called: false }));
    expect(canRiichi(q, frame(me, { ...empty, river }), 29)).toBe(false); // 残り3枚
  });
  it('途中から続けられ、AIと同じ答えは全部一致、損失は合計する', () => {
    const best: DupAnswers = Object.fromEntries(p.steps.map((s) => [s.frame.discardIndex, { tile: mjaiTile(s.decision?.pred[p.base] ?? '') ?? s.frame.tile, riichi: false }]));
    const b = scoreOf(p, best);
    expect(b.n).toBeGreaterThanOrEqual(MIN_STEPS);
    expect(b.match).toBe(b.n);
    expect(b.loss).toBeNull();
    expect(scoreOf(p, real(p)).n).toBe(b.n);
    expect(nextStep(p, {})).toBe(0);
    expect(nextStep(p, { 0: best[0] })).toBe(1);
    expect(nextStep(p, best)).toBe(p.steps.length);
    const q: DupProblem = { ...p, lossType: 0, steps: p.steps.slice(0, 2).map((s) => ({ ...s, decision: { ...s.decision!, lossDist: [{ '5m': 1.5 }] } })) };
    // 赤五は普通の五として数える
    expect(scoreOf(q, { 0: { tile: 51, riichi: false }, 1: { tile: 15, riichi: false } })).toMatchObject({ loss: 3, lossN: 2 });
  });
  it('まだ解いていない局を先に、その中で簡単な局から', () => {
    const a = { ...p, key: 'a', difficulty: { level: 1, split: 1 } };
    const b = { ...p, key: 'b', difficulty: { level: 4, split: 5 } };
    const c = { ...p, key: 'c', difficulty: null };
    expect(orderProblems([c, b, a], new Set(['a'])).map((x) => x.key)).toEqual(['b', 'c', 'a']);
  });
});
