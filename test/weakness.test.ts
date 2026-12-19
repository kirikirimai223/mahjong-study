import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractMiai, miaiTenhou, type MiaiResult } from '../src/lib/miai';
import { matchStats } from '../src/lib/naga';
import { roundFacts, type DiscardContext, type StatInput } from '../src/lib/playerStats';
import type { TenhouJson } from '../src/core/tenhou';
import {
  axisWord, buildWeakness, examplesOf, groupTotals, isAllLast, MIN_N, rate, SITUATIONS, styleAxes, worstSituation,
  type SituationId, type TypeReport,
} from '../src/lib/weakness';

const res: MiaiResult = JSON.parse(gunzipSync(readFileSync(new URL('./miai-review.json.gz', import.meta.url))).toString());
const game = miaiTenhou(res.review);
const sum = extractMiai(res);
const inputs: StatInput[] = game.log.map((round, i) => {
  const json = { ...game, log: [round] };
  const r = round as [number[]];
  const k = sum.kyokus.find((x) => x.kyoku === r[0][0] && x.honba === r[0][1]);
  return { roundId: `r${i}`, gameId: 'g', json, unknownHands: [], ai: k ? [{ reportId: sum.reportId, types: sum.types, kyoku: k }] : [] };
});
const same = (x: string) => x;

describe('打牌したときの状況', () => {
  it('どの家の打牌も1回ずつ、何打目かの順に呼ばれる', () => {
    for (const x of inputs) {
      const seen: DiscardContext[] = [];
      const f = roundFacts(x.json, [], 0, (c) => seen.push(c));
      for (const s of f.seats) {
        const mine = seen.filter((c) => c.seat === s.seat);
        expect(mine.length).toBe(s.discards);
        expect(mine.map((c) => c.index)).toEqual(mine.map((_, i) => i));
      }
      // 立直が無ければ現物かどうかは決めない。自分の立直の後は selfRiichi
      for (const c of seen) expect(c.safe == null).toBe(!c.othersRiichi);
      for (const s of f.seats) {
        if (!s.riichi) continue;
        const mine = seen.filter((c) => c.seat === s.seat);
        const from = mine.findIndex((c) => c.selfRiichi);
        if (from >= 0) expect(mine.slice(from).every((c) => c.selfRiichi)).toBe(true);
      }
    }
  });
});

describe('弱点レポート', () => {
  const data = buildWeakness(inputs, same);
  const name = game.name.find((n) => data.get(n)?.[4].types.size)!;
  const e = data.get(name)![4];
  const seat = game.name.indexOf(name);

  it('全体の判断の数と悪手の数は、モデルごとの一致率・悪手率と同じ数え方（立直の後のツモ切りを除く）', () => {
    const want = new Map<string, { n: number; bad: number }>();
    for (const x of inputs) {
      for (const s of matchStats(x.ai, seat)) {
        const w = want.get(s.type) ?? { n: 0, bad: 0 };
        w.n += s.n; w.bad += s.bad; want.set(s.type, w);
      }
    }
    for (const t of e.types.values()) {
      const w = want.get(t.type)!;
      expect(t.all.n).toBeLessThanOrEqual(w.n);
      expect(t.all.n).toBeGreaterThan(0);
      expect(t.all.bad).toBe(w.bad);
      expect(t.match).toBeLessThanOrEqual(t.all.n);
    }
  });

  it('場面ごとの悪手は全体の悪手から数え、代表的な悪手はその場面のものを悪い順に出す', () => {
    for (const t of e.types.values()) {
      for (const s of SITUATIONS) {
        expect(t.by[s.id].n).toBeLessThanOrEqual(t.all.n);
        expect(t.by[s.id].bad).toBeLessThanOrEqual(t.all.bad);
        if (s.id !== 'call') expect(t.bads.filter((b) => b.situations.includes(s.id)).length).toBeLessThanOrEqual(t.by[s.id].bad);
        const ex = examplesOf(t, s.id);
        expect(ex.length).toBeLessThanOrEqual(3);
        for (const b of ex) expect(b.situations).toContain(s.id);
        for (let i = 1; i < ex.length; i++) expect(ex[i - 1].p ?? 1).toBeLessThanOrEqual(ex[i].p ?? 1);
      }
      for (const b of t.bads) {
        expect(b.seat).toBe(seat);
        if (b.turn <= 6) expect(b.situations.includes('early') || b.situations.includes('vsRiichi')).toBe(true);
        if (b.turn >= 13) expect(b.situations).toContain('late');
      }
    }
  });

  it('解析していない局は数えない（雀風も）', () => {
    const none = buildWeakness(inputs.map((x) => ({ ...x, ai: [] })), same);
    expect(none.size).toBe(0);
    const all = buildWeakness(inputs.map((x) => ({ ...x, ai: [] })), same, false);
    expect(all.get(name)![4].style.furo.d).toBe(inputs.length);
    expect(all.get(name)![4].types.size).toBe(0);
  });

  it('グループの合計と雀風の軸', () => {
    const g = groupTotals(data, 4);
    const t = [...e.types.values()][0];
    expect(g.types.get(t.type)!.all.n).toBeGreaterThanOrEqual(t.all.n);
    expect(g.style.furo.d).toBe(game.name.filter(Boolean).length * inputs.filter((x) => x.ai.length).length);
    const axes = styleAxes(e, g, t.type);
    expect(axes.map((a) => a.id)).toEqual(['push', 'furo', 'riichi', 'ai']);
    for (const a of axes) if (a.me != null) { expect(a.me).toBeGreaterThanOrEqual(0); expect(a.me).toBeLessThanOrEqual(1); }
    expect(axes[3].me).toBeCloseTo(t.match / t.all.n);
    // この人を除くと、くらべる相手はほかの人だけになる
    const others = groupTotals(data, 4, name);
    expect(others.style.furo.d).toBe(g.style.furo.d - e.style.furo.d);
    expect(others.types.get(t.type)?.all.n ?? 0).toBe(g.types.get(t.type)!.all.n - t.all.n);
  });
});

describe('いちばんの課題', () => {
  const blank = () => Object.fromEntries(SITUATIONS.map((s) => [s.id, { n: 0, bad: 0 }])) as Record<SituationId, { n: number; bad: number }>;
  const report = (by: Partial<Record<SituationId, [number, number]>>, all: [number, number]): TypeReport => {
    const b = blank();
    for (const [k, v] of Object.entries(by)) b[k as SituationId] = { n: v[0], bad: v[1] };
    return { type: 'x', all: { n: all[0], bad: all[1] }, match: 0, by: b, bads: [] };
  };
  it(`判断が${MIN_N}回以上あり、全体より悪手率が高い場面のうち、いちばん高いもの`, () => {
    expect(worstSituation(report({ vsRiichi: [20, 5], late: [10, 2], early: [5, 4] }, [100, 10]))).toBe('vsRiichi');
    expect(worstSituation(report({ early: [MIN_N - 1, 9] }, [100, 10]))).toBe(null);
    expect(worstSituation(report({ early: [20, 1] }, [100, 10]))).toBe(null);
    expect(rate({ n: 0, bad: 0 })).toBe(0);
  });
  it('雀風の一言は、ほかのメンバーの平均と比べる', () => {
    const a = { id: 'push' as const, label: '押し引き', low: '守り寄り', high: '攻め寄り', me: 0.5, group: 0.3, d: 10 };
    expect(axisWord(a)).toBe('ほかのメンバーより攻め寄り');
    expect(axisWord({ ...a, me: 0.1 })).toBe('ほかのメンバーより守り寄り');
    expect(axisWord({ ...a, me: 0.31 })).toBe('ほかのメンバーと同じくらい');
    expect(axisWord({ ...a, me: null })).toBe(null);
  });
});

describe('オーラス', () => {
  const j = (disp: string, names = ['a', 'b', 'c', 'd']) => ({ name: names, rule: { disp }, log: [] } as unknown as TenhouJson);
  it('東南戦は南四局、東風戦は東四局、三人打ちは1つ前から', () => {
    expect(isAllLast(j('般南喰赤'), 7)).toBe(true);
    expect(isAllLast(j('般南喰赤'), 6)).toBe(false);
    expect(isAllLast(j('般南喰赤'), 8)).toBe(true);
    expect(isAllLast(j('般東喰赤'), 3)).toBe(true);
    expect(isAllLast(j('般東喰赤'), 2)).toBe(false);
    expect(isAllLast(j('三般南喰赤', ['a', 'b', 'c', '']), 6)).toBe(true);
    expect(isAllLast(j('三般南喰赤', ['a', 'b', 'c', '']), 5)).toBe(false);
  });
});
