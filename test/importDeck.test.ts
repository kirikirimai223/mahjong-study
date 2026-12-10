import { describe, expect, it } from 'vitest';
import { DECK_STAGES, deckFail, deckGo, deckLog, deckStart } from '../src/lib/importDeck';

describe('取り込みの段階カード', () => {
  it('段階を進めると、終わった段階の時間が積み重なる（飛ばした段階は0秒）', () => {
    let d = deckStart('読んでいます');
    expect(d.stage).toBe(0);
    d = deckGo(d, 2, '3局が一致', 0);
    expect(d.stage).toBe(2);
    expect(d.times).toHaveLength(2);
    expect(d.times[1]).toBe(0);
    d = deckLog(d, '東1局に書き込みました', 1 / 3);
    expect(d.progress).toBeCloseTo(1 / 3);
    expect(d.logs.map((l) => l.m)).toEqual(['3局が一致', '東1局に書き込みました']);
    d = deckGo(d, DECK_STAGES.length, '完了', 1);
    expect(d.times).toHaveLength(DECK_STAGES.length);
  });
  it('失敗すると、記録の最後に赤い行が入る', () => {
    const d = deckFail(deckStart('読んでいます'), '読めませんでした');
    expect(d.error).toBe('読めませんでした');
    expect(d.logs.at(-1)).toMatchObject({ m: '読めませんでした', err: true });
  });
});
