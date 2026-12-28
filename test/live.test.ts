import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractMiai, miaiTenhou, type MiaiResult } from '../src/lib/miai';
import { MIAI_BAD_P } from '../src/lib/naga';
import { liveFlags, liveRound, rankOrder, splitPoints } from '../src/lib/live';

const res: MiaiResult = JSON.parse(gunzipSync(readFileSync(new URL('./miai-review.json.gz', import.meta.url))).toString());
const game = miaiTenhou(res.review);
const sum = extractMiai(res);

describe('当日モード', () => {
  it('局ごとの結果と収支、次の局の始めの点数につながる', () => {
    for (let i = 0; i + 1 < game.log.length; i++) {
      const r = liveRound({ ...game, log: [game.log[i]] })!;
      const nx = liveRound({ ...game, log: [game.log[i + 1]] })!;
      expect(r.kind).not.toBe('none');
      expect(r.head.length).toBeGreaterThan(0);
      // 供託の出入りがあるので、点数の合計のずれは立直棒の分だけ
      const after = r.start.map((s, k) => s + r.deltas[k]);
      for (let k = 0; k < 4; k++) expect(Math.abs(after[k] - nx.start[k]) % 1000).toBe(0);
    }
  });
  it('AIと分かれた打牌は悪手だけ、悪い順', () => {
    const fl = sum.kyokus.flatMap((k) => liveFlags(k, sum.types[0], 99));
    expect(fl.length).toBeGreaterThan(0);
    for (const f of fl) expect(f.p).toBeLessThan(MIAI_BAD_P);
    const one = liveFlags(sum.kyokus.find((k) => liveFlags(k, sum.types[0], 99).length > 1), sum.types[0], 99);
    if (one.length > 1) expect(one[0].p).toBeLessThanOrEqual(one[1].p);
    expect(liveFlags(null, '')).toEqual([]);
  });
  it('結果の字は、点数の前だけで分ける', () => {
    expect(splitPoints('30符3飜1000-2000点')).toEqual(['30符3飜', '1000-2000点']);
    expect(splitPoints('満貫4000点∀')).toEqual(['満貫', '4000点∀']);
    expect(splitPoints('+8,000')).toEqual(['+8,000']);
    expect(splitPoints('流局')).toEqual(['流局']);
  });
  it('順位', () => {
    expect(rankOrder([25000, 32000, 25000, 18000])).toEqual([1, 0, 2, 3]);
  });
});
