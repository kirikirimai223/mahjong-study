import { describe, expect, it } from 'vitest';
import { fitTableWidth } from '../src/lib/stageFit';

describe('fitTableWidth', () => {
  it('余裕があれば画面の幅いっぱい', () => {
    expect(fitTableWidth({ vh: 852, top: 50, others: 300, maxW: 370, ratio: 1.07 })).toBe(370);
  });
  it('AIが多くて残りが足りなければ、卓を縮めて収める', () => {
    const w = fitTableWidth({ vh: 852, top: 50, others: 450, maxW: 370, ratio: 1.07 });
    expect(w).toBe(Math.floor((852 - 50 - 450 - 4) / 1.07));
    expect(50 + 450 + w * 1.07).toBeLessThanOrEqual(852);
  });
  it('小さくなりすぎない', () => {
    expect(fitTableWidth({ vh: 600, top: 50, others: 600, maxW: 370, ratio: 1 })).toBe(200);
  });
});
