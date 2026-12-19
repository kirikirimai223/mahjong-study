import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractNaga, mergeNaga, type NagaDecision } from '../src/lib/naga';
import { parseTenhou } from '../src/core/tenhou';
import { replayFrames } from '../src/core/replay';
import { bubbleOf, expectedRank, kanBars, kanToShow, outlookSeries, wallLeft } from '../src/lib/nagaLook';

// 実際のNAGAレポート（東2局1本場）。end_type・game_rank・machi を持つ
const report = JSON.parse(gunzipSync(readFileSync(new URL('./naga-report.json.gz', import.meta.url))).toString());
const log = parseTenhou(JSON.stringify({ title: ['', ''], name: ['A', 'B', 'C', 'D'], rule: { disp: '般南喰赤', aka: 1 }, log: JSON.parse(report.custom_haihu[0]) }));
const frames = replayFrames(log);
const k = extractNaga(report, 'x').kyokus[0];

describe('表示：NAGA風の、終局・順位の見込み', () => {
  it('打牌ごとに、4家の終局の見込み（和了・放銃・横移動・流局）と順位の見込みと待ちを持つ', () => {
    const d = k.decisions[0];
    expect(d.outlook?.end).toHaveLength(4);
    for (const e of d.outlook!.end!) expect(e.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
    for (const r of d.outlook!.rank!) expect(r.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 2);
    // 東家（0）は配牌で聴牌（1筒・6筒待ち）
    expect(d.outlook?.waits?.[0]).toEqual(['1p', '6p']);
    expect(d.outlook?.waits?.[1]).toEqual([]);
  });
  it('期待順位は、順位の見込みの重みつきの平均', () => {
    expect(expectedRank([1, 0, 0, 0])).toBe(1);
    expect(expectedRank([0.25, 0.25, 0.25, 0.25])).toBeCloseTo(2.5);
    expect(expectedRank([0.5, 0, 0, 0.5])).toBeCloseTo(2.5);
  });
  it('グラフの値は、見込みの無い局面では直前の値を使う', () => {
    const o = (v: number) => ({ end: [[v, 0, 0, 1 - v], [0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1]] });
    const at = (s: number, i: number) => (s === 0 && i === 1 ? undefined : o(i / 10));
    const fs = [{ seat: 0, discardIndex: 0 }, { seat: 0, discardIndex: 1 }, { seat: 0, discardIndex: 2 }, { seat: 0, discardIndex: 3, end: {} as never }];
    expect(outlookSeries(fs, at, 0).map((x) => x?.[0])).toEqual([0, 0, 0.2, 0.2]);
    expect(outlookSeries(fs, () => undefined, 0)).toEqual([null, null, null, null]);
  });
  it('解析を2つまとめても、見込みは残る', () => {
    const m = mergeNaga([
      { reportId: 'a', types: ['A'], kyoku: { ...k, decisions: k.decisions.map((d) => ({ ...d, outlook: undefined })) } },
      { reportId: 'b', types: ['B'], kyoku: k },
    ])!;
    const d0 = k.decisions[0];
    expect(m.kyoku.decisions.find((d) => d.seat === d0.seat && d.discardIndex === d0.discardIndex)?.outlook).toEqual(d0.outlook);
  });
});

describe('表示：NAGA風の、山の残り枚数', () => {
  it('打牌の直前の残り枚数が、NAGAのレポートの left_hai_num と同じ', () => {
    const count = [0, 0, 0, 0];
    let checked = 0;
    for (const e of report.pred[0].slice(1)) {
      const m = e.info.msg;
      if (m.type !== 'dahai') continue;
      const f = frames.find((x) => x.seat === m.actor && x.discardIndex === count[m.actor] && !x.end);
      count[m.actor]++;
      if (!f) continue;
      expect(wallLeft(f.seats)).toBe(m.left_hai_num);
      checked++;
    }
    expect(checked).toBeGreaterThan(30);
  });
});

describe('表示：NAGA風の、NAGAの一言', () => {
  const base = { calls: [], type: 0, typeName: 'ニシキ', callerName: (s: number) => `席${s}` };
  const dec = (over: Partial<NagaDecision>): NagaDecision => ({ seat: 0, discardIndex: 0, real: '1m', pred: ['1m'], realP: [0.95], top: [[{ tile: '1m', p: 0.95 }]], riichi: [null], ...over });
  const frame = frames[0];
  it('同じ打牌なら、選ぶ確率で言い方を変える', () => {
    expect(bubbleOf({ ...base, frame, decision: dec({}) })).toMatchObject({ tile: '1m', tone: 'ok', text: expect.stringContaining('一択') });
    expect(bubbleOf({ ...base, frame, decision: dec({ realP: [0.6] }) })?.text).toContain('同じ考え');
    expect(bubbleOf({ ...base, frame, decision: dec({ realP: [0.3] }) })?.text).toContain('悩ましい');
  });
  it('違う打牌なら、AIの推奨と実際の打牌の確率を言い、損失悪手ならそう言う', () => {
    const d = dec({ real: '9p', pred: ['9s'], realP: [0], top: [[{ tile: '9s', p: 0.96 }]] });
    expect(bubbleOf({ ...base, frame, decision: d })).toMatchObject({ tile: '9s', tone: 'bad', text: 'ニシキなら9索（96%）。実際の9筒は0%で、悪手です。' });
    const d2 = dec({ real: '9p', pred: ['9s'], realP: [0.3], top: [[{ tile: '9s', p: 0.6 }]] });
    expect(bubbleOf({ ...base, frame, decision: d2 })).toMatchObject({ tone: 'ng', text: 'ニシキなら9索（60%）。実際の9筒は30%です。' });
  });
  it('立直の判断が違えば、立直のことを言う', () => {
    expect(bubbleOf({ ...base, frame, decision: dec({ riichi: [0.8], realRiichi: false }) })?.text).toBe('ニシキなら立直します（80%）。');
    expect(bubbleOf({ ...base, frame, decision: dec({ riichi: [0.2], realRiichi: true }) })?.text).toBe('ニシキならダマにします（立直 20%）。');
  });
  it('打牌の判断が無ければ鳴きの判断、それも無ければ何も言わない（誰が切ったかは言わない）', () => {
    const call = { seat: 2, from: 0, discardIndex: 0, tile: '5m', opts: [{ skip: 0.2, pon: 0.8 }], real: 'skip' };
    expect(bubbleOf({ ...base, frame, decision: undefined, calls: [call] })).toMatchObject({ tone: 'ng', text: '席2はスルーでした。ニシキならポン（80%）です。' });
    expect(bubbleOf({ ...base, frame, decision: undefined })).toBeNull();
    expect(bubbleOf({ ...base, frame: frames[frames.length - 1], decision: undefined })).toBeNull();
  });
  it('槓をせずに切ったが、AIは槓をするなら、槓と、槓をしないときの打牌を言う', () => {
    const d = dec({ real: '9p', pred: ['E'], realP: [0.1], kan: [{ skip: 0.02, ankan: 0.98 }], realKan: 'skip' });
    expect(bubbleOf({ ...base, frame, decision: d })).toMatchObject({ tone: 'ng', text: 'ニシキなら暗槓（98%）。槓をしないなら東を切ります。' });
    // 槓をしないのが推奨なら、いつもの打牌の一言
    const d2 = dec({ kan: [{ skip: 0.9, ankan: 0.1 }], realKan: 'skip' });
    expect(bubbleOf({ ...base, frame, decision: d2 })?.tone).toBe('ok');
  });
});

describe('表示：NAGA風の、槓の棒', () => {
  it('暗槓・加槓だけを棒にする（しないは出さない）', () => {
    expect(kanBars({ skip: 0.01, ankan: 0.99 })).toEqual([{ key: 'ankan', p: 0.99 }]);
    expect(kanBars(null)).toEqual([]);
  });
  it('槓の直前の局面と、槓をせずに切った局面だけに出し、槓をした後の打牌には出さない', () => {
    const kan = [{ skip: 0, ankan: 1 }];
    expect(kanToShow({ kan, realKan: 'skip' }, 0, false)).toEqual({ skip: 0, ankan: 1 });
    expect(kanToShow({ kan, realKan: 'ankan' }, 0, true)).toEqual({ skip: 0, ankan: 1 });
    expect(kanToShow({ kan, realKan: 'ankan' }, 0, false)).toBeNull();
    expect(kanToShow(undefined, 0, false)).toBeNull();
  });
});
