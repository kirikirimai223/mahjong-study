import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractNaga, mergeNaga, riskyTiles, type NagaOther } from '../src/lib/naga';

// 実際のNAGAレポート（東2局1本場。南家が途中で立直する）。tenpai_s/t/k・danger_s/t/k を持つ
const report = JSON.parse(gunzipSync(readFileSync(new URL('./naga-report.json.gz', import.meta.url))).toString());

describe('他家の聴牌率・放銃の危険度', () => {
  const k = extractNaga(report, 'x').kyokus[0];
  it('打牌ごとに、打牌する家から見たほかの3家（下家・対面・上家）の見積もりを持つ', () => {
    const d = k.decisions[0];
    expect(d.seat).toBe(1);
    expect(d.others?.map((o) => o.seat)).toEqual([2, 3, 0]);
    for (const o of d.others!) expect(o.tenpai).toBeGreaterThanOrEqual(0);
  });
  it('立直した家は、ほかの家から見て聴牌率がほぼ100%になり、危険度の高い牌がある', () => {
    // 南家（1）の立直の後の、西家（2）の打牌：上家が南家
    const after = k.decisions.filter((d) => d.seat === 2 && d.others?.find((o) => o.seat === 1)?.tenpai === 1);
    expect(after.length).toBeGreaterThan(0);
    const o = after[0].others!.find((x) => x.seat === 1)!;
    expect(Math.max(...Object.values(o.danger))).toBeGreaterThan(0.9);
  });
  it('手牌のうち危険度の高い牌を、同じ種類を1つにまとめて高い順に出す', () => {
    const o: NagaOther = { seat: 1, tenpai: 0.8, danger: { '5m': 0.9, '1p': 0.2, E: 0.05 } };
    // 赤五（51）は普通の五萬として数え、2枚あっても1つ
    expect(riskyTiles(o, [15, 51, 21, 41, 33])).toEqual([{ tile: 15, p: 0.9 }, { tile: 21, p: 0.2 }, { tile: 41, p: 0.05 }]);
    expect(riskyTiles(o, [15, 21, 41], 2).map((x) => x.tile)).toEqual([15, 21]);
    expect(riskyTiles(o, [33])).toEqual([]);
  });
  it('解析を2つまとめても、見積もりは残る', () => {
    const m = mergeNaga([
      { reportId: 'a', types: ['A'], kyoku: { ...k, decisions: k.decisions.map((d) => ({ ...d, others: undefined })) } },
      { reportId: 'b', types: ['B'], kyoku: k },
    ])!;
    const d0 = k.decisions[0];
    expect(m.kyoku.decisions.find((d) => d.seat === d0.seat && d.discardIndex === d0.discardIndex)?.others).toEqual(d0.others);
  });
});
