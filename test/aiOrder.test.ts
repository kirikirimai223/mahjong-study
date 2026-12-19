import { describe, expect, it } from 'vitest';
import { dropIndex, moveItem, reorderTypes } from '../src/lib/aiOrder';

describe('AIの並べ替え', () => {
  it('つかんだ項目を離した位置へ入れ、間の項目は1つずつずれる', () => {
    expect(moveItem(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveItem(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveItem(['a', 'b', 'c'], 1, 1)).toEqual(['a', 'b', 'c']);
  });
  it('範囲の外へは動かさない（端で止まる）', () => {
    expect(moveItem(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
    expect(moveItem(['a', 'b', 'c'], 1, 9)).toEqual(['a', 'c', 'b']);
    expect(moveItem(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
  });
  it('この局に無いタイプの順は後ろに残す', () => {
    expect(reorderTypes(['甲', '乙', '丙'], ['丁', '甲', '乙', '丙'], 2, 0)).toEqual(['丙', '甲', '乙', '丁']);
    expect(reorderTypes(['甲', '乙'], [], 0, 1)).toEqual(['乙', '甲']);
  });
  it('動かした距離が行の高さの半分を越えたら隣の位置になる', () => {
    expect(dropIndex(0, 10, 30, 4)).toBe(0);
    expect(dropIndex(0, 16, 30, 4)).toBe(1);
    expect(dropIndex(0, 70, 30, 4)).toBe(2);
    expect(dropIndex(2, -50, 30, 4)).toBe(0);
    expect(dropIndex(1, 500, 30, 4)).toBe(3);
    expect(dropIndex(1, -500, 30, 4)).toBe(0);
    expect(dropIndex(1, 40, 0, 4)).toBe(1);
  });
});
