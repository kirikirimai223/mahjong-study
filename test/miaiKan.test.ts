import { describe, expect, it } from 'vitest';
import { extractMiai, type MiaiResult } from '../src/lib/miai';
import { mergeNaga } from '../src/lib/naga';

// ツモってきた中で加槓 → 嶺上牌（4索）をツモ切り、の局面（実際の対局の東1局を短くしたもの）
const res: MiaiResult = {
  id: 'kan-test',
  review: {
    names: ['A', 'B', 'C', 'D'], seat: 0, bot_name: 'B',
    events: [
      { type: 'start_game' },
      { type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0 },
      { type: 'tsumo', actor: 0, pai: 'C' },
      { type: 'kakan', actor: 0, pai: 'C', consumed: ['C', 'C', 'C'] },
      { type: 'tsumo', actor: 0, pai: '4s' },
      { type: 'dahai', actor: 0, pai: '4s', tsumogiri: true },
      { type: 'end_kyoku' },
    ],
    results: [],
    decisions: [
      {
        at: 2, played: 0, options: [
          { event: { type: 'kakan', actor: 0, pai: 'C', consumed: ['C', 'C', 'C'] }, p: 0.9, reward: 570 },
          { event: { type: 'dahai', actor: 0, pai: 'C' }, p: 0.1, reward: 525 },
        ],
      },
      {
        at: 4, played: 0, options: [
          { event: { type: 'dahai', actor: 0, pai: '4s' }, p: 1, reward: 300 },
          { event: { type: 'dahai', actor: 0, pai: '5s' }, p: 0, reward: 280 },
        ],
      },
    ],
  },
} as unknown as MiaiResult;

describe('Miai：ツモってきた牌で槓したときの判断', () => {
  it('槓のあとの打牌に、槓の判断の詳しい評価（期待値）が付く', () => {
    const d = extractMiai(res).kyokus[0].decisions[0];
    expect(d.real).toBe('4s');
    expect(d.realKan).toBe('kakan');
    expect(d.kan?.[0]).toEqual({ skip: 0.1, kakan: 0.9 });
    // 打牌の判断は嶺上牌のあとのもの
    expect(d.miai?.[0]?.pick).toBe('4s');
    // 槓の判断：加槓するか、中を切るか
    const k = d.kanMiai?.[0];
    expect(k?.pick).toBe('kakan');
    expect(k?.real).toBe('kakan');
    expect(k?.ev).toEqual({ kakan: 5.7, C: 5.25 });
  });

  it('ほかのAIの解析と合わせても、槓の判断の評価はMiaiのタイプの位置に残る', () => {
    const s = extractMiai(res);
    const other = { reportId: 'naga:x', types: ['NAGA'], kyokus: [{ ...s.kyokus[0], decisions: s.kyokus[0].decisions.map((d) => ({ ...d, miai: undefined, kanMiai: undefined })) }] };
    const merged = mergeNaga([{ reportId: other.reportId, types: other.types, kyoku: other.kyokus[0] }, { reportId: s.reportId, types: s.types, kyoku: s.kyokus[0] }]);
    const d = merged!.kyoku.decisions[0];
    expect(d.kanMiai).toHaveLength(2);
    expect(d.kanMiai?.[0]).toBeNull();
    expect(d.kanMiai?.[1]?.pick).toBe('kakan');
  });

  it('槓をしていない打牌には付かない', () => {
    const plain = { ...res, review: { ...res.review, events: res.review.events.filter((e) => e.type !== 'kakan'), decisions: [res.review.decisions[1]] } };
    plain.review.decisions = [{ ...res.review.decisions[1], at: 3 }];
    const d = extractMiai(plain).kyokus[0].decisions[0];
    expect(d.kanMiai).toBeUndefined();
  });
});

describe('いつもの表示の槓の判断の行', () => {
  it('加槓と中切りを、確率と期待値（第一候補との差）で並べる', async () => {
    const { kanChoices } = await import('../src/lib/miaiLook');
    const k = extractMiai(res).kyokus[0].decisions[0].kanMiai![0]!;
    expect(kanChoices(k)).toEqual([
      { key: 'kakan', p: 0.9, ev: 5.7, loss: null },
      { key: 'C', p: 0.1, ev: 5.25, loss: expect.closeTo(-0.45, 5) },
    ]);
  });
});

describe('Miai：暗槓が推奨でも、槓をしないときの打牌の評価が残る', () => {
  const ank: MiaiResult = {
    id: 'ankan-test',
    review: {
      names: ['A', 'B', 'C', 'D'], seat: 0, bot_name: 'B',
      events: [
        { type: 'start_game' },
        { type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0 },
        { type: 'tsumo', actor: 0, pai: '9p' },
        { type: 'dahai', actor: 0, pai: '9p', tsumogiri: true },
        { type: 'end_kyoku' },
      ],
      results: [],
      decisions: [{
        at: 2, played: 2, options: [
          { event: { type: 'ankan', actor: 0, consumed: ['3p', '3p', '3p', '3p'] }, p: 0.996 },
          { event: { type: 'dahai', actor: 0, pai: 'E' }, p: 0.003 },
          { event: { type: 'dahai', actor: 0, pai: '9p' }, p: 0.001 },
        ],
      }],
    },
  } as unknown as MiaiResult;
  it('打牌の評価は「槓をしないなら」の割合で、推奨の打牌も槓以外から選ぶ', () => {
    const d = extractMiai(ank).kyokus[0].decisions[0];
    expect(d.kan?.[0]).toEqual({ skip: 0.004, ankan: 0.996 });
    expect(d.realKan).toBe('skip');
    expect(d.pred[0]).toBe('E');
    expect(d.dist?.[0]).toEqual({ E: 0.75, '9p': 0.25 });
    expect(d.realP[0]).toBe(0.25);
  });
});
