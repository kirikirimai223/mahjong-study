import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractNaga } from '../src/lib/naga';
import { aiSummary, analyzedSeats, gameResult } from '../src/lib/gameSummary';
import { parseTenhou, toTenhouJson } from '../src/core/tenhou';
import { SAMPLE_URL, RINSHAN_URL } from './fixtures';

const report = JSON.parse(gunzipSync(readFileSync(new URL('./naga-eval-report.json.gz', import.meta.url))).toString());

describe('対局のまとめ（AIごと）', () => {
  const sum = extractNaga(report, 'x');
  const list = sum.kyokus.map((kyoku) => ({ types: sum.types, kyoku }));
  it('素の推奨度と悪手確信度を取り込む', () => {
    const d = sum.kyokus.flatMap((k) => k.decisions).find((x) => x.loss?.[1]);
    expect(d?.rawP?.[1]).toHaveLength(2);
    expect(d?.rawP?.[0]).toBeDefined();
    expect(typeof d?.loss?.[1]?.conf).toBe('number');
  });
  it('類似度・一致率・損失の値を出す', () => {
    const seat = analyzedSeats(list, sum.types[0])[0];
    const s = aiSummary(list, seat);
    expect(s.map((x) => x.type)).toEqual(sum.types);
    for (const x of s) {
      expect(x.n).toBeGreaterThan(0);
      expect(x.similarity!).toBeGreaterThanOrEqual(x.accuracy!);
      expect(x.similarity!).toBeLessThanOrEqual(100);
      expect(x.similarityRaw).not.toBeNull();
      expect(x.lossBadRate).not.toBeNull();
      expect(x.meanBadConf).not.toBeNull();
      expect(x.totalLoss!).toBeGreaterThanOrEqual(0);
    }
  });
  it('立直後の打牌は数えない', () => {
    const k = sum.kyokus[0];
    const r = k.decisions.find((d) => d.realRiichi);
    if (!r) return;
    const after = k.decisions.filter((d) => d.seat === r.seat && d.discardIndex > r.discardIndex).length;
    const before = k.decisions.filter((d) => d.seat === r.seat && d.discardIndex <= r.discardIndex && d.pred[0] != null).length;
    expect(aiSummary([{ types: sum.types, kyoku: k }], r.seat)[0].n).toBe(before);
    expect(after).toBeGreaterThan(0);
  });
});

describe('対局のまとめ（順位・和了など）', () => {
  it('持ち点・順位・ウマオカ込を出す', () => {
    const g = gameResult([toTenhouJson(parseTenhou(SAMPLE_URL))])!;
    // 南三局 2本場：21200,13800,63200,1800 → C が 4500 点和了、立直していた D が放銃
    expect(g.final).toEqual([21200, 13800, 67700, -2700]);
    expect(g.rank).toEqual([2, 3, 1, 4]);
    expect(g.umaoka).toEqual([1.2, -26.2, 77.7, -52.7]);
    expect(g.seats[2]).toMatchObject({ horaCount: 1, horaPoint: 4500 });
    expect(g.seats[3]).toMatchObject({ hojuCount: 1, hojuPoint: 3500 });
    expect(g.timeline.map((t) => t.label)).toEqual(['南3-2', '終局']);
  });
  it('立直棒を引く（和了者の収支に自分の立直棒は入っていない）', () => {
    const g = gameResult([toTenhouJson(parseTenhou(RINSHAN_URL))])!;
    expect(g.seats[3].riichi).toBe(1);
    expect(g.final[3]).toBe(19500 + 9000 - 1000);
  });
});

describe('対局のまとめ（Miai・極雀・epsilon）', async () => {
  const { extractMiai } = await import('../src/lib/miai');
  const { extractGokujan } = await import('../src/lib/gokujan');
  const { extractEpsilon } = await import('../src/lib/epsilon');
  const { miai, toEpsilon } = await import('./epsilonFixture');
  const gk = JSON.parse(gunzipSync(readFileSync(new URL('./gokujan-review.json.gz', import.meta.url))).toString());
  const cases = [['Miai', extractMiai(miai)], ['極雀', extractGokujan(gk, 'x')], ['epsilon', extractEpsilon(toEpsilon(miai))]] as const;
  for (const [name, sum] of cases) {
    it(`${name}：類似度・一致率・打牌推奨度悪手率を出し、損失の値は無し`, () => {
      const list = sum.kyokus.map((kyoku) => ({ types: sum.types, kyoku }));
      const seat = analyzedSeats(list, sum.types[0])[0];
      expect(seat).toBeDefined();
      const s = aiSummary(list, seat)[0];
      expect(s.n).toBeGreaterThan(0);
      expect(s.similarity!).toBeGreaterThanOrEqual(s.accuracy!);
      expect(s.similarityRaw).toBe(s.similarity);
      expect(s.recBadRate).not.toBeNull();
      expect([s.lossBadRate, s.meanBadConf, s.totalLoss]).toEqual([null, null, null]);
    });
  }
});
