import { describe, expect, it } from 'vitest';
import { agariScore, basePoints } from '../src/core/score';

const s = (han: number, fu: number, winner: number, from: number, dealer = 0, honba = 0, kyotaku = 0) => agariScore({ han, fu, winner, from, dealer, honba, kyotaku });

describe('翻と符から点数', () => {
  it('子のロン・親のロン', () => {
    expect(s(2, 30, 1, 2)).toMatchObject({ points: '30符2飜2000点', deltas: [0, 2000, -2000, 0] });
    expect(s(3, 40, 0, 2)).toMatchObject({ points: '40符3飜7700点', deltas: [7700, 0, -7700, 0] });
    expect(s(4, 30, 1, 3).points).toBe('30符4飜7700点');
  });
  it('子のツモ・親のツモ', () => {
    expect(s(2, 30, 1, 1)).toMatchObject({ points: '30符2飜500-1000点', deltas: [-1000, 2000, -500, -500] });
    expect(s(1, 30, 0, 0)).toMatchObject({ points: '30符1飜500点∀', deltas: [1500, -500, -500, -500] });
  });
  it('満貫以上は名前で書く', () => {
    expect(s(5, 30, 1, 2).points).toBe('満貫8000点');
    expect(s(4, 40, 1, 2).points).toBe('満貫8000点');
    expect(s(6, 30, 1, 1).points).toBe('跳満3000-6000点');
    expect(s(13, 30, 0, 0).points).toBe('役満16000点∀');
    expect(basePoints(8, 30).limit).toBe('倍満');
    expect(basePoints(11, 30).limit).toBe('三倍満');
  });
  it('本場と供託', () => {
    expect(s(2, 30, 1, 2, 0, 2, 1).deltas).toEqual([0, 2000 + 600 + 1000, -2600, 0]);
    expect(s(2, 30, 1, 1, 0, 1, 0).deltas).toEqual([-1100, 2300, -600, -600]);
  });
});
