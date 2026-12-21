import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractMiai, miaiTenhou, type MiaiResult } from '../src/lib/miai';
import { MIAI_BAD_P, mjaiTile } from '../src/lib/naga';
import type { StatInput } from '../src/lib/playerStats';
import { buildQuestions, isCorrect, orderQuestions } from '../src/lib/quiz';

const res: MiaiResult = JSON.parse(gunzipSync(readFileSync(new URL('./miai-review.json.gz', import.meta.url))).toString());
const game = miaiTenhou(res.review);
const sum = extractMiai(res);
const inputs: StatInput[] = game.log.map((round, i) => {
  const json = { ...game, log: [round] };
  const r = round as [number[]];
  const k = sum.kyokus.find((x) => x.kyoku === r[0][0] && x.honba === r[0][1]);
  return { roundId: `r${i}`, gameId: 'g', json, unknownHands: [], ai: k ? [{ reportId: sum.reportId, types: sum.types, kyoku: k }] : [] };
});

describe('何切る問題集', () => {
  const qs = buildQuestions(inputs);
  it('悪手の局面だけを問題にし、AIの1番手が手の中にある', () => {
    const bads = sum.kyokus.flatMap((k) => k.decisions).filter((d) => d.realP[0] != null && d.realP[0]! < MIAI_BAD_P && d.pred[0] && d.pred[0].replace(/r$/, '') !== d.real.replace(/r$/, ''));
    expect(qs.length).toBeGreaterThan(0);
    expect(qs.length).toBeLessThanOrEqual(bads.length);
    for (const q of qs) {
      expect(q.realP).toBeLessThan(MIAI_BAD_P);
      expect(q.best).not.toBe(q.real);
      const all = [...q.hand, ...(q.drawn != null ? [q.drawn] : [])];
      expect(all.length % 3).toBe(2);
      expect(all.some((t) => isCorrect(q, t))).toBe(true);
      expect(q.ranking[0].p).toBeGreaterThanOrEqual(q.ranking[q.ranking.length - 1].p);
      expect(q.name).toBe(game.name[q.seat]);
    }
  });
  it('答えの判定（赤五は普通の五）', () => {
    const q = { ...qs[0], best: '5m' };
    expect(isCorrect(q, 15)).toBe(true);
    expect(isCorrect(q, 51)).toBe(true);
    expect(isCorrect(q, mjaiTile('6m')!)).toBe(false);
  });
  it('まだ解いていない問題を先に出す', () => {
    const answered = new Map([[qs[0].key, { correct: true, later: false }]]);
    const o = orderQuestions(qs, answered);
    expect(o[o.length - 1].key).toBe(qs[0].key);
    expect(o).toHaveLength(qs.length);
  });
});
