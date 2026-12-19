import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { analysisFit, misfitText } from '../src/lib/analysisFit';
import { extractNaga } from '../src/lib/naga';
import { extractGokujan, gokujanTenhou, type GokujanResult } from '../src/lib/gokujan';
import { extractMiai, miaiTenhou, type MiaiResult } from '../src/lib/miai';
import { epsilonTenhou, extractEpsilon } from '../src/lib/epsilon';
import { miai, toEpsilon } from './epsilonFixture';

const gz = (f: string) => JSON.parse(gunzipSync(readFileSync(new URL(f, import.meta.url))).toString());
type Json = { log: unknown[] };
/** 半荘の牌譜から、1局分（局ごとに保存している形） */
const one = (j: Json, i: number) => ({ ...j, log: [j.log[i]] });

const gok: GokujanResult = gz('./gokujan-review.json.gz');
const mi: MiaiResult = gz('./miai-review.json.gz');
const eps = toEpsilon(miai);
const games = [
  ['極雀', gokujanTenhou(gok.data) as unknown as Json, extractGokujan(gok, 'x')],
  ['Miai', miaiTenhou(mi.review) as unknown as Json, extractMiai(mi)],
  ['epsilon', epsilonTenhou(eps) as unknown as Json, extractEpsilon(eps)],
] as const;

describe('取り込む解析が、この局の牌譜のものか', () => {
  it.each(games)('%s：同じ対局の局は、どの局も打牌がすべて合う', (_n, json, sum) => {
    for (const [i, k] of sum.kyokus.entries()) {
      const f = analysisFit(k, one(json, i));
      expect(f.ok).toBe(true);
      expect(f.same).toBe(f.checked);
    }
  });
  it.each(games)('%s：別の局の牌譜には合わない', (_n, json, sum) => {
    for (const [i, k] of sum.kyokus.entries()) {
      expect(analysisFit(k, one(json, (i + 1) % json.log.length)).ok).toBe(false);
    }
  });
  it('局・本場が同じでも、別の対局の解析は合わない', () => {
    // 極雀の東1局の解析を、Miai の対局の東1局に付けようとする
    const k = games[0][2].kyokus[0];
    const i = games[1][2].kyokus.findIndex((x) => x.kyoku === k.kyoku && x.honba === k.honba);
    expect(i).toBeGreaterThanOrEqual(0);
    const f = analysisFit(k, one(games[1][1], i));
    expect(f.ok).toBe(false);
    expect(misfitText(f)).toContain('別の対局の解析');
  });
  it('NAGAのカスタム牌譜：同じ局には合い、打牌を1つ変えただけなら合う・半分変えると合わない', () => {
    const report = gz('./naga-report.json.gz');
    const json = { title: ['', ''], name: report.player_info.name, rule: { disp: '般南喰赤', aka: 1 }, log: report.custom_haihu.flatMap((s: string) => JSON.parse(s)) };
    const k = extractNaga(report, 'r').kyokus[0];
    expect(analysisFit(k, json)).toEqual({ checked: 40, same: 40, ok: true });
    const swap = (n: number) => ({ ...k, decisions: k.decisions.map((d, i) => (i < n ? { ...d, real: d.real === '1m' ? '9p' : '1m' } : d)) });
    expect(analysisFit(swap(1), json).ok).toBe(true);
    expect(analysisFit(swap(20), json).ok).toBe(false);
  });
  it('牌譜が無い局・打牌の無い解析は、確かめられない（null）', () => {
    const k = games[0][2].kyokus[0];
    expect(analysisFit(k, null).ok).toBeNull();
    expect(analysisFit({ ...k, decisions: [] }, one(games[0][1], 0)).ok).toBeNull();
  });
});
