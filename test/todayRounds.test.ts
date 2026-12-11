import { describe, expect, it } from 'vitest';
import { agoLabel, pickToday } from '../src/lib/todayRounds';
import type { QuizQuestion } from '../src/lib/quiz';

const q = (roundId: string, n = 0) => ({ key: `${roundId}:0-${n}`, roundId } as unknown as QuizQuestion);
const today = new Date(2026, 11, 11);

describe('今日の局', () => {
  it('区切りの日にいちばん近い勉強会から1つずつ選ぶ', () => {
    const held: Record<string, string> = { a: '2026-12-10', b: '2026-12-08', c: '2026-12-03', d: '2026-11-26', e: '2026-11-12', f: '2026-10-08', g: '2026-09-10', h: '2026-12-11' };
    const cards = pickToday(Object.keys(held).map((r) => q(r)), (r) => held[r.split('-')[0]], today);
    expect(cards.map((c) => [c.held, c.label])).toEqual([
      ['2026-12-10', '昨日'], ['2026-12-08', '3日前'], ['2026-12-03', '1週間前'], ['2026-11-26', '2週間前'],
      ['2026-11-12', '1か月前'], ['2026-10-08', '2か月前'], ['2026-09-10', '3か月前'],
    ]);
  });
  it('今日の勉強会と、近い日に勉強会がない区切りは出さない。同じ勉強会は2回使わない', () => {
    const held: Record<string, string> = { a: '2026-12-11', b: '2026-12-04' };
    const cards = pickToday([q('a'), q('b'), q('b', 1)], (r) => held[r], today);
    expect(cards.map((c) => c.held)).toEqual(['2026-12-04']);
    expect(cards[0].label).toBe('1週間前');
  });
  it('同じ日なら同じ問題、日が変わると選び直す', () => {
    const qs = Array.from({ length: 9 }, (_, i) => q('x', i));
    const one = pickToday(qs, () => '2026-12-10', today)[0].q.key;
    expect(pickToday(qs, () => '2026-12-10', today)[0].q.key).toBe(one);
    const keys = new Set([11, 12, 13, 14, 15].map((d) => pickToday(qs, () => '2026-12-10', new Date(2026, 11, d))[0]?.q.key));
    expect(keys.size).toBeGreaterThan(1);
  });
  it('何日前の言い方', () => {
    expect([1, 2, 5, 7, 14, 30, 60, 400].map(agoLabel)).toEqual(['昨日', '一昨日', '5日前', '1週間前', '2週間前', '1か月前', '2か月前', '1年前']);
  });
});
