import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractMiai, type MiaiResult } from '../src/lib/miai';
import { miaiFileSummary } from '../src/lib/miaiFile';
import { aiSummary } from '../src/lib/gameSummary';
import { decisionBad, isMiaiType, matchStats, mergeNaga, type NagaKyoku } from '../src/lib/naga';

// Miai のサイト（https://riichi.miai.moe/understand）の悪手率：実際の選択を Miai が1%未満の確率でしか選ばない判断の割合。
// 実際の解析結果には、判断ごとにサイトの印（matched・bad）が入っている
const load = (f: string): MiaiResult => {
  const j = JSON.parse(gunzipSync(readFileSync(new URL(f, import.meta.url))).toString());
  return j.review ? j : { id: 'x', review: j };
};
const files = ['./miai-review.json.gz', './miai-full-review.json.gz'];
const listOf = (r: MiaiResult) => { const s = extractMiai(r); return s.kyokus.map((kyoku) => ({ types: s.types, kyoku })); };
/** サイトの印（matched・bad）を取ったもの（jandemy の中で動かした Miai と同じ形） */
const noMarks = (r: MiaiResult): MiaiResult => ({ ...r, review: { ...r.review, decisions: r.review.decisions.map(({ at, played, options }) => ({ at, played, options })) } });
/** この版より前に取り込んだもの（数えた結果も、判断ごとの印も無い） */
const oldKyoku = ({ tally: _t, ...k }: NagaKyoku): NagaKyoku => ({
  ...k, decisions: k.decisions.map(({ bad: _b, ...d }) => d), calls: k.calls?.map(({ bad: _b, ...c }) => c),
});

describe('Miai の悪手率をサイトと合わせる', () => {
  for (const f of files) {
    const r = load(f);
    const ds = r.review.decisions;
    const want = { n: ds.length, match: ds.filter((d) => d.matched).length, bad: ds.filter((d) => d.bad).length };
    it(`${f}：判断の数・一致の数・悪手の数がサイトと同じ`, () => {
      expect(want.bad).toBeGreaterThan(0);
      expect(matchStats(listOf(r), 'all')[0]).toMatchObject(want);
      expect(matchStats(listOf(r), r.review.seat)[0]).toMatchObject(want);
      expect(matchStats(listOf(r), (r.review.seat + 1) % 4)[0].n).toBe(0);
      expect(aiSummary(listOf(r), r.review.seat)[0].recBadRate).toBe(Math.round((want.bad / want.n) * 1000) / 10);
    });
    it(`${f}：サイトの印が無くても（jandemy の中の解析）、選べる手が2つ以上ある判断だけを同じ決め方で数える`, () => {
      const multi = ds.filter((d) => d.options.length > 1);
      expect(matchStats(listOf(noMarks(r)), 'all')[0]).toMatchObject({ n: multi.length, match: multi.filter((d) => d.matched).length, bad: want.bad });
    });
    it(`${f}：前に取り込んだ解析でも、悪手の数はサイトと同じ`, () => {
      const old = listOf(r).map((x) => ({ ...x, kyoku: oldKyoku(x.kyoku) }));
      expect(matchStats(old, 'all')[0].bad).toBe(want.bad);
    });
  }
  it('書き出したファイル（立直あり）：選べる手が1つだけの判断は数えず、サイトの印と同じ数になる', () => {
    const { file, rounds } = JSON.parse(gunzipSync(readFileSync(new URL('./miai-file.json.gz', import.meta.url))).toString());
    const ds = file.decisions as { played: number | null; matched: boolean | null; bad: boolean | null; options: unknown[] }[];
    const marked = ds.filter((d) => d.matched != null);
    expect(ds.filter((d) => d.played != null && d.options.length === 1).length).toBeGreaterThan(0);
    const want = { n: marked.length, match: marked.filter((d) => d.matched).length, bad: marked.filter((d) => d.bad).length };
    const count = (f: typeof file) => { const { summary: s } = miaiFileSummary(f, rounds); return matchStats(s.kyokus.map((kyoku) => ({ types: s.types, kyoku })), 'all')[0]; };
    expect(count(file)).toMatchObject(want);
    // 前に取り込んだもの：立直の後のツモ切りは除く（この半荘の宣言牌はどれも1択なので、サイトとちょうど同じになる）
    const s = miaiFileSummary(file, rounds).summary;
    const old = matchStats(s.kyokus.map((k) => ({ types: s.types, kyoku: oldKyoku(k) })), 'all')[0];
    expect([old.n, old.bad]).toEqual([want.n, want.bad]);
    // 印が無くても（matched・bad を消しても）同じ
    expect(count({ ...file, decisions: file.decisions.map(({ matched: _m, bad: _b, ...d }: Record<string, unknown>) => d) })).toMatchObject(want);
  });
  it('実際に選んだものが分からない判断は数えない', () => {
    const r = load(files[0]);
    const i = r.review.decisions.findIndex((d) => d.bad && d.options.some((o) => o.event.type === 'none'));
    const cut = { ...r, review: { ...r.review, decisions: r.review.decisions.map((d, x) => (x === i ? { ...d, played: null, matched: null, bad: null } : d)) } };
    const [a, b] = [matchStats(listOf(r), 'all')[0], matchStats(listOf(cut), 'all')[0]];
    expect([b.n, b.bad]).toEqual([a.n - 1, a.bad - 1]);
  });
  it('ほかのAIとまとめても、Miai は1%、ほかは5%のまま', () => {
    const s = extractMiai(load(files[0]));
    const k = s.kyokus.find((x) => x.tally![0]!.bad > 0)!;
    const other = { reportId: 'o', types: ['極雀'], kyoku: oldKyoku(k) };
    const m = mergeNaga([other, { reportId: 'm', types: s.types, kyoku: k }])!;
    const [o, mi] = matchStats([m], 'all');
    expect(o).toEqual(matchStats([other], 'all')[0]);
    expect(mi).toEqual(matchStats([{ types: s.types, kyoku: k }], 'all')[0]);
    const d = { seat: 0, discardIndex: 0, real: '1m', pred: ['9m', '9m'], realP: [0.03, 0.03], top: [[], []], riichi: [null, null] };
    expect([decisionBad(d, 0, '極雀'), decisionBad(d, 1, 'Miai A')]).toEqual([true, false]);
  });
  it('前に取り込んだ解析：立直する確率と、立直して切る牌の確率を分けて見る', () => {
    const d = { seat: 0, discardIndex: 0, real: '1m', pred: ['1m'], realP: [0.006], top: [[]], riichi: [0.06], realRiichi: true };
    expect(decisionBad(d, 0, 'Miai C')).toBe(false); // 立直6%・その牌10%
    expect(decisionBad({ ...d, riichi: [0.006] }, 0, 'Miai C')).toBe(true);
  });
  it('名前で Miai を見分ける', () => {
    expect(['Miai', 'Miai C（ラス回避）・jandemy', 'pxr', 'ニシキ', undefined].map(isMiaiType)).toEqual([true, true, false, false, false]);
  });
});
