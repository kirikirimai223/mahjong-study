import { describe, expect, it } from 'vitest';
import { greeting, linePath, roundBars } from '../src/lib/homeStats';

const today = new Date(2026, 11, 7); // 2026/12/7（月）

describe('roundBars', () => {
  it('週：直近7日、最後が今日', () => {
    const b = roundBars(['2026-12-07', '2026-12-07', '2026-12-01', '2026-11-30'], 'week', today);
    expect(b).toHaveLength(7);
    expect(b[6]).toEqual({ label: '今日', value: 2, current: true });
    expect(b[0].value).toBe(1); // 12/1（火）
    expect(b.reduce((a, x) => a + x.value, 0)).toBe(3);
  });
  it('4週：7日ずつ', () => {
    const b = roundBars(['2026-12-07', '2026-12-01', '2026-11-30', '2026-11-10', '2026-11-09'], 'month', today);
    expect(b.map((x) => x.value)).toEqual([1, 0, 1, 2]);
  });
  it('年：12か月', () => {
    const b = roundBars(['2026-12-07', '2026-01-03', '2025-12-31'], 'year', today);
    expect(b).toHaveLength(12);
    expect(b[0].label).toBe('1月');
    expect(b.map((x) => x.value)).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  });
});

describe('linePath', () => {
  it('点が2つ以上で折れ線になる', () => {
    expect(linePath([1], 100, 50)).toBe('');
    expect(linePath([0, 10], 100, 50, 0)).toBe('M0.0,50.0 L100.0,0.0');
  });
});

it('greeting', () => {
  expect(greeting(new Date(2026, 0, 1, 8))).toBe('おはようございます');
  expect(greeting(new Date(2026, 0, 1, 20))).toBe('こんばんは');
});
