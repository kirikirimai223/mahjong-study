import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractMiai, miaiTenhou, type MiaiResult } from '../src/lib/miai';
import { dealInSeats, isMiaiFile, kyokuOfLabel, miaiFileSummary, readAnalysisFile, roundEvents, type MiaiFile } from '../src/lib/miaiFile';
import type { NagaKyoku } from '../src/lib/naga';

const load = <T,>(name: string): T => JSON.parse(gunzipSync(readFileSync(new URL(name, import.meta.url))).toString());

// 実際にMiaiの解析画面から書き出したファイルと、その半荘の牌譜（局ごと）。東1〜東3の4局だけ残し、名前は伏せてある。暗槓・流局のある局を含む
const real = load<{ file: MiaiFile; rounds: unknown[] }>('./miai-file.json.gz');
// 牌譜まで入ったMiaiの解析結果（URLから読むもの）。ここから「書き出したファイル」と同じ形を作って比べる
const res = load<MiaiResult>('./miai-review.json.gz');

/** 牌譜まで入った解析結果を、書き出したファイルの形（牌譜なし。kyoku は E1-0 など、ev は pt）にする */
function asFile(r: MiaiResult): MiaiFile {
  let label = '';
  const labelAt = r.review.events.map((e) => {
    if (e.type === 'start_kyoku') label = `${e.bakaze}${e.kyoku}-${e.honba}`;
    return label;
  });
  return {
    names: r.review.names, seat: r.review.seat,
    decisions: r.review.decisions.map((d) => ({
      at: d.at, kyoku: labelAt[d.at], played: d.played, matched: d.matched, bad: d.bad,
      options: d.options.map((o) => ({ event: o.event, p: o.p, ev: o.reward == null ? null : o.reward / 100 })),
    })),
  };
}
/** 局ごとの牌譜（天鳳形式・1局分）にばらす */
const splitRounds = (r: MiaiResult) => {
  const j = miaiTenhou(r.review);
  return j.log.map((round) => ({ ...j, log: [round] }));
};
/** 比べるところ（Miaiの詳しい評価のうち、ファイルに無い和了率・放銃率は除く） */
const strip = (k: NagaKyoku) => ({
  ...k,
  decisions: k.decisions.map(({ miai, ...d }) => ({ ...d, miai: miai?.map((m) => m && { pick: m.pick, real: m.real, p: m.p, ev: m.ev }) })),
});

describe('Miaiから書き出したファイル（牌譜なし）の取り込み', () => {
  it('書き出したファイルを見分ける。牌譜まで入った解析結果とは区別する', () => {
    expect(isMiaiFile(real.file)).toBe(true);
    expect(isMiaiFile(res.review)).toBe(false);
    expect(isMiaiFile({ names: [], seat: 0 })).toBe(false);
    expect(kyokuOfLabel('S3-2')).toEqual({ kyoku: 6, honba: 2 });
    expect(kyokuOfLabel('x')).toBeNull();
  });

  it('牌譜から作り直した出来事の並びが、Miaiの出来事と同じ', () => {
    const evs = res.review.events;
    const starts = evs.flatMap((e, i) => (e.type === 'start_kyoku' ? [i] : []));
    splitRounds(res).forEach((j, i) => {
      const seg = evs.slice(starts[i], starts[i + 1] ?? evs.length).filter((e) => e.type !== 'end_game');
      const mine = roundEvents(j);
      expect(mine.map((e) => `${e.type}:${e.actor ?? ''}:${e.pai ?? ''}`)).toEqual(seg.map((e) => `${e.type}:${e.actor ?? ''}:${e.pai ?? ''}`));
    });
  });

  it('牌譜に合わせて読んだ判断が、URLから取り込んだときと同じになる', () => {
    const want = extractMiai(res);
    const { summary, fit } = miaiFileSummary(asFile(res), splitRounds(res));
    expect(fit.every((x) => x.aligned === x.total)).toBe(true);
    expect(summary.types).toEqual(['Miai']);
    expect(summary.reportId).toMatch(/^miai:file-[0-9a-f]{8}$/);
    expect(summary.kyokus.map(strip)).toEqual(want.kyokus.map(strip));
  });

  it('書き出したファイルのモデル名（bot）が解析の名前に入り、どのMiaiか分かる', () => {
    const { summary } = miaiFileSummary({ ...asFile(res), bot: 'A' }, splitRounds(res));
    expect(summary.types).toEqual(['Miai A']);
    const withMode = miaiFileSummary({ ...asFile(res), bot: 'C', mode: 'avoid_fourth' }, splitRounds(res)).summary;
    expect(withMode.types).toEqual(['Miai C（ラス回避）']);
  });

  it('実際に書き出したファイル：全局のすべての判断が牌譜と合い、期待値も入る', () => {
    const { summary, fit } = miaiFileSummary(real.file, real.rounds);
    expect(fit.map((x) => x.label)).toEqual(['E1-0', 'E2-0', 'E2-1', 'E3-0']);
    expect(fit.every((x) => x.total > 0 && x.aligned === x.total)).toBe(true);
    expect(summary.kyokus.map((k) => [k.kyoku, k.honba])).toEqual([[0, 0], [1, 0], [1, 1], [2, 0]]);
    const ds = summary.kyokus.flatMap((k) => k.decisions);
    expect(ds.every((d) => d.seat === real.file.seat)).toBe(true);
    // 最初の打牌：1p を切って、Miai の第一候補と一致
    expect(ds[0]).toMatchObject({ discardIndex: 0, real: '1p', pred: ['1p'] });
    expect(ds[0].miai![0]!.ev['1p']).toBeCloseTo(-1.2139, 3);
    // 立直した打牌が2回（ファイルの played が reach の判断と同じ数）
    expect(ds.filter((d) => d.realRiichi)).toHaveLength(2);
    // 不一致の数が、ファイルの matched: false の打牌の判断と同じ
    const own = real.file.decisions.filter((d) => d.played != null && d.options.some((o) => o.event.type === 'dahai'));
    const misses = ds.filter((d) => d.pred[0] != null && d.pred[0].replace(/r$/, '') !== d.real.replace(/r$/, '')).length;
    expect(misses).toBeLessThanOrEqual(own.filter((d) => d.matched === false).length);
    expect(misses).toBeGreaterThan(0);
  });

  it('書き出したファイルの和了率・放銃率が、Miai風の守備・攻撃の表の形で入る', () => {
    const { summary } = miaiFileSummary(real.file, real.rounds);
    const m = summary.kyokus[0].decisions[0].miai![0]!;
    const o = real.file.decisions[0].options[0]; // 1p を切る選択肢
    // 攻撃：リーチ・ダマ・副露 × 打点6段階（classes の先頭18個）。合計は和了率と同じ
    expect(m.atk['1p'].map((r) => r.length)).toEqual([6, 6, 6]);
    expect(m.atk['1p'].flat().reduce((a, b) => a + b, 0)).toBeCloseTo((o as unknown as { win: { total: number } }).win.total, 3);
    // 守備：手牌の牌ごとに、上家・対面・下家の列
    const want = (real.file.decisions[0] as unknown as { tiles_deal_in: Record<string, { next: number; opposite: number; previous: number }> }).tiles_deal_in['1p'];
    const cols = m.def['1p'].map((c) => (c ?? []).reduce((a, b) => a + b, 0));
    expect(cols[0]).toBeCloseTo(want.previous, 3);
    expect(cols[1]).toBeCloseTo(want.opposite, 3);
    expect(cols[2]).toBeCloseTo(want.next, 3);
    // 家ごとの打点の内訳は、ファイルの by_seat_points そのまま（上家・対面・下家の列は previous・opposite・next）
    type Raw = Record<string, { by_seat_points: Record<string, Record<string, number>> }>;
    const vec = (r: Record<string, number>) => ['1000', '2000', '4000', '8000', '12000', '18000'].map((k) => Math.round(r[k] * 10000) / 10000).join(',');
    const seen = new Set(real.file.decisions.flatMap((d) => Object.entries((d as unknown as { tiles_deal_in: Raw }).tiles_deal_in)
      .flatMap(([pai, v]) => ['previous', 'opposite', 'next'].map((k, c) => `${pai.replace(/r$/, '')}:${c}:${vec(v.by_seat_points[k])}`))));
    let checked = 0;
    for (const d of summary.kyokus.flatMap((k) => k.decisions)) {
      for (const [k, cols] of Object.entries(d.miai?.[0]?.def ?? {})) {
        cols.forEach((v, c) => { expect(seen.has(`${k}:${c}:${v!.join(',')}`)).toBe(true); checked++; });
      }
    }
    expect(checked).toBeGreaterThan(100);
    // 守備の表が出る局面がある
    expect(summary.kyokus.flatMap((k) => k.decisions).some((d) => Object.keys(d.miai?.[0]?.def ?? {}).length > 3)).toBe(true);
  });

  it('放銃率：家ごとの打点（by_seat_points）があればそのまま、無ければ家ごとの合計と打点ごとの合計を保って分ける', () => {
    const p = (a: number, b: number) => ({ 1000: a, 2000: b, 4000: 0, 8000: 0, 12000: 0, 18000: 0 });
    expect(dealInSeats({ next: 0.03, by_points: p(0.01, 0.02), by_seat_points: { next: p(0.01, 0.02), previous: p(0.005, 0) } }))
      .toEqual([[100, 200, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [50, 0, 0, 0, 0, 0]]);
    const v = dealInSeats({ next: 0.06, opposite: 0, previous: 0.02, by_points: { 1000: 0.02, 2000: 0.04, 4000: 0.02, 8000: 0, 12000: 0, 18000: 0 } });
    expect(v).toEqual([[150, 300, 150, 0, 0, 0], [0, 0, 0, 0, 0, 0], [50, 100, 50, 0, 0, 0]]);
    expect(dealInSeats({})).toEqual([[0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0]]);
  });

  it('別の対局の牌譜には付けない（判断が牌譜と合わない局は入れない）', () => {
    const other = load<MiaiResult>('./miai-full-review.json.gz');
    const { summary, fit } = miaiFileSummary(real.file, splitRounds(other));
    expect(summary.kyokus).toHaveLength(0);
    const e1 = fit.find((x) => x.label === 'E1-0')!;
    expect(e1.aligned / e1.total).toBeLessThan(0.9);
    // 牌譜の無い局は、合った判断が0
    expect(fit.find((x) => x.label === 'E3-0')).toMatchObject({ aligned: 0 });
  });

  it('ファイルを読んで種類を見分ける（JSONでも gzip でも）', async () => {
    const text = JSON.stringify(real.file);
    expect((await readAnalysisFile(new Blob([text]))).kind).toBe('miai-file');
    const full = await readAnalysisFile(new Blob([readFileSync(new URL('./miai-review.json.gz', import.meta.url))]));
    expect(full.kind).toBe('miai');
    if (full.kind === 'miai') expect(full.res.id).toBe(res.id);
    expect((await readAnalysisFile(new Blob([readFileSync(new URL('./epsilon-review.json.gz', import.meta.url))]))).kind).toBe('epsilon');
    await expect(readAnalysisFile(new Blob(['not json']))).rejects.toThrow('ファイルを読めませんでした');
  });
});
