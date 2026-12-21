import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { callBad, decisionBad, discardBad, extractNaga, matchStats, mergeNaga } from '../src/lib/naga';

// 2026年12月の更新（損失悪手・補正推奨度）が入った実際のNAGAレポートの東3局（ニシキ／アナンタ／ウロボロス）。
// 使わない項目（危険度・聴牌予測など）と対局者の名前は除いてある
const report = JSON.parse(gunzipSync(readFileSync(new URL('./naga-eval-report.json.gz', import.meta.url))).toString());
const s = extractNaga(report, 'x');
const k = s.kyokus[0];
/** 悪手確信度（conf）を除いた、予測損失と損失悪手だけ */
const pb = (l: (import('../src/lib/naga').NagaLoss | null)[] | undefined) => l?.map((x) => x && { pt: x.pt, bad: x.bad });

describe('NAGAの損失の見積もり（損失悪手・予測損失・補正推奨度）', () => {
  it('タイプごとの予測損失の単位を読む。ウロボロスは自分の配分の pt', () => {
    expect(s.types).toEqual(['ニシキ', 'アナンタ', 'ウロボロス']);
    expect([k.kyoku, k.honba]).toEqual([2, 0]);
    expect(k.lossUnit).toEqual(['段位pt', '段位pt', 'pt（+90/+10/-30/-70）']);
  });
  it('推奨度は補正推奨度に入れ替わる（第一候補は変わらない）', () => {
    const d0 = k.decisions[0];
    expect(d0).toMatchObject({ seat: 2, discardIndex: 0, real: 'S', pred: ['S', 'S', 'S'] });
    // 素の推奨度ではほぼ南の一択だが、補正後は損の小さい北・9萬にも分かれる
    expect(d0.top[1].map((c) => c.tile)).toEqual(['S', 'N', '9m']);
    expect(d0.realP[1]).toBe(0.396);
    expect(pb(d0.loss)).toEqual([{ pt: 0, bad: false }, { pt: 0, bad: false }, { pt: 0, bad: false }]);
    // 牌ごとの予測損失（段位pt）
    expect(d0.lossDist![1]!.N).toBe(0.02);
    expect(d0.lossDist![1]!['5m']).toBe(1.28);
  });
  it('損失悪手は「予測損失が下限以上で、確信度が線以上」。損が大きくても確かでなければ悪手にしない', () => {
    // 北家の立直宣言の7索：アナンタは2.66段位pt損と見るが確かではない、ウロボロスは損失悪手
    const d = k.decisions.find((x) => x.seat === 3 && x.discardIndex === 4)!;
    expect(d.realRiichi).toBe(true);
    expect(pb(d.loss)).toEqual([null, { pt: 2.66, bad: false }, { pt: 2.07, bad: true }]);
    expect(d.loss![2]!.conf).toBeGreaterThanOrEqual(0.95);
    expect([decisionBad(d, 1, 'NAGA'), decisionBad(d, 2, 'NAGA')]).toEqual([false, true]);
    expect(discardBad(d, 2, 'NAGA')).toBe(true);
    // ニシキ（v2.2）は立直しない打牌にだけ損失の見積もりがあるので、ここは推奨度5%未満の決め方のまま
    expect(d.loss![0]).toBeNull();
    expect(decisionBad(d, 0, 'NAGA')).toBe(false);
  });
  it('鳴きの判断にも損失の見積もりが付く', () => {
    expect(k.calls!.length).toBe(12);
    expect(pb(k.calls![0].loss)).toEqual([null, { pt: 0, bad: false }, { pt: 0, bad: false }]);
    expect(k.calls!.every((c) => !callBad(c, 1, 'NAGA'))).toBe(true);
  });
  it('一致率・悪手率は損失悪手で数え、平均予測損失のもとも足す', () => {
    const st = matchStats([{ types: s.types, kyoku: k }], 3);
    expect(st.map((x) => [x.type, x.n, x.match, x.bad])).toEqual([['ニシキ', 10, 9, 0], ['アナンタ', 10, 8, 0], ['ウロボロス', 10, 7, 1]]);
    expect(st[1]).toMatchObject({ lossN: 8, lossPt: 3.08, unit: '段位pt' });
  });
  it('ほかの解析とまとめても、損失の値はタイプの並びに合わせて残る', () => {
    const other = { reportId: 'y', types: ['極雀'], kyoku: { ...k, lossUnit: undefined, decisions: k.decisions.map((d) => ({ ...d, pred: [d.pred[0]], realP: [d.realP[0]], top: [d.top[0]], riichi: [d.riichi[0]], dist: [d.dist![0]], kan: undefined, loss: undefined, lossDist: undefined })), calls: [] } };
    const m = mergeNaga([other, { reportId: 'x', types: s.types, kyoku: k }])!;
    expect(m.types).toEqual(['極雀', 'ニシキ', 'アナンタ', 'ウロボロス']);
    expect(m.kyoku.lossUnit).toEqual([null, '段位pt', '段位pt', 'pt（+90/+10/-30/-70）']);
    const d = m.kyoku.decisions.find((x) => x.seat === 3 && x.discardIndex === 4)!;
    expect(pb(d.loss)).toEqual([null, null, { pt: 2.66, bad: false }, { pt: 2.07, bad: true }]);
  });
});

describe('損失の見積もりの無いレポートは、これまでどおり', () => {
  const old = extractNaga(JSON.parse(gunzipSync(readFileSync(new URL('./naga-report.json.gz', import.meta.url))).toString()), 'o');
  it('損失の値は付かない', () => {
    expect(old.kyokus[0].lossUnit).toBeUndefined();
    expect(old.kyokus[0].decisions.every((d) => !d.loss && !d.lossDist)).toBe(true);
  });
  it('何切る問題は、推奨度5%未満の打牌から作る', () => {
    const d0 = old.kyokus[0].decisions[0];
    expect(discardBad(d0, 0, 'NAGA')).toBe(true); // 9筒（0.1%）
  });
});
