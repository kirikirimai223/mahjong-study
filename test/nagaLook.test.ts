import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractNaga, mergeNaga } from '../src/lib/naga';
import { parseTenhou } from '../src/core/tenhou';
import { replayFrames } from '../src/core/replay';
import { expectedRank, kanBars, kanToShow, outlookSeries, wallLeft } from '../src/lib/nagaLook';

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

describe('AIの名前の出し方', () => {
  it('jandemy の中で解析したものは「・jandemy」の代わりに小さな印を付ける', async () => {
    const { aiName, LOCAL_MARK } = await import('../src/lib/aiName');
    expect(aiName('Miai C（ラス回避）・jandemy')).toBe(`Miai C（ラス回避）${LOCAL_MARK}`);
    expect(aiName('ニシキ')).toBe('ニシキ');
  });
});

describe('Miaiの解析中の短い表示', () => {
  it('終わった数と全部の数だけを出す', async () => {
    const { jobShort } = await import('../src/lib/miaiJob');
    const j = { running: true, tasks: [{ state: 'done' }, { state: 'run' }, { state: 'wait' }] } as unknown as Parameters<typeof jobShort>[0];
    expect(jobShort(j)).toBe('Miai解析中 1/3');
    expect(jobShort({ ...j, stopping: true })).toBe('Miai停止中 1/3');
  });
});

describe('卓の各家の名前の下の見込み', () => {
  it('Miai の評価から、ほかの家ごとにいちばん危ない牌を選ぶ（def は 上家・対面・下家 の順）', async () => {
    const { dangerBySeat } = await import('../src/lib/nagaLook');
    const def = { '1m': [[0.01, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0.002, 0.001, 0, 0, 0, 0]], E: [[0, 0, 0, 0, 0, 0], [0.05, 0.03, 0, 0, 0, 0], null] };
    // 打牌する家は 1（南家）：上家=0、対面=3、下家=2
    const r = dangerBySeat({ def }, 1);
    expect(r[0]).toEqual({ tile: '1m', p: 0.01 });
    expect(r[3].tile).toBe('E');
    expect(r[3].p).toBeCloseTo(0.08);
    expect(r[2].tile).toBe('1m');
    expect(r[1]).toBeUndefined();
  });
  it('聴牌率（NAGA）・危ない牌（Miai）・終局の見込み（NAGA）を席ごとにまとめる', async () => {
    const { seatInfos } = await import('../src/lib/nagaLook');
    const d = {
      seat: 0, discardIndex: 0, real: '1m', pred: [null, null], realP: [], top: [], riichi: [],
      others: [{ seat: 1, tenpai: 0.3, danger: {} }],
      miai: [null, { pick: '1m', real: '1m', p: {}, ev: {}, atk: {}, def: { '9p': [null, null, [0.1, 0, 0, 0, 0, 0]] } }],
      outlook: { end: [[0.5, 0.1, 0.2, 0.2], [0.1, 0.1, 0.4, 0.4], [0, 0, 0, 1], [0, 0, 0, 1]] },
    };
    const s = seatInfos(d as never, 0);
    expect(s[1]).toEqual({ tenpai: 0.3, danger: { tile: '9p', p: 0.1 }, end: [0.1, 0.1, 0.4, 0.4] });
    expect(s[0]).toEqual({ end: [0.5, 0.1, 0.2, 0.2] });
  });
});
