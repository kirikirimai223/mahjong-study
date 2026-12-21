import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { miaiTenhou, type MiaiResult } from '../src/lib/miai';
import { roundEvents } from '../src/lib/miaiFile';
import type { MjaiEvent } from '../src/lib/mikiri';
import { analysisFit } from '../src/lib/analysisFit';
import { mergeNaga, type NagaDecision } from '../src/lib/naga';
import { pxrIndex, pxrOthers, pxrReview, pxrSummary, type PxrDecision, type PxrOutput } from '../src/lib/pxr';
import { loadFeatures, prepareRound } from '../src/lib/pxrModel';

const gz = (f: string) => JSON.parse(gunzipSync(readFileSync(new URL(f, import.meta.url))).toString());
// 実際の半荘（名前は伏せてある）と、その南家の判断を pxr（v1.1）に評価させた結果
const res: MiaiResult = gz('./miai-review.json.gz');
const outs: (PxrOutput & { ki: number; event: number; kind: string })[] = gz('./pxr-outputs.json.gz');
const game = miaiTenhou(res.review);
const rounds = game.log.map((l) => ({ ...game, log: [l] }));
const SEAT = 1;
const names = ['A', 'B', 'C', 'D'];
let x: Awaited<ReturnType<typeof loadFeatures>>;
beforeAll(async () => { x = await loadFeatures(readFileSync(new URL('../src/vendor/pxr/pxrweb.wasm', import.meta.url))); });

describe('pxr の解析', () => {
  it('牌譜（天鳳形式）から、4人とも最後まで判断を作れる。南家の判断は、評価した結果と順番まで同じ', () => {
    rounds.forEach((r, ki) => {
      const evs = roundEvents(r) as MjaiEvent[];
      for (let s = 0; s < 4; s++) expect(prepareRound(x, evs, s).every((d) => d.legal.length > 1)).toBe(true);
      const ds = prepareRound(x, evs, SEAT);
      expect(ds.map((d) => [d.event, d.kind])).toEqual(outs.filter((o) => o.ki === ki).map((o) => [o.event, o.kind]));
      expect(ds[0]?.fresh).toBe(true);
    });
  });
  it('計算の部品が途中で止まったら、日本語で知らせ、止まった部品のメモリには触らない', () => {
    let freed = 0;
    const stopped = { memory: new WebAssembly.Memory({ initial: 4 }), pxr_alloc: () => 0, pxr_free: () => { freed++; }, pxr_prepare: () => { throw new WebAssembly.RuntimeError('unreachable'); } };
    expect(() => prepareRound(stopped, [], SEAT)).toThrow('牌譜を読めませんでした');
    expect(freed).toBe(0);
  });
  it('選べる行動の番号は重ならず、確率の合計は1になる', () => {
    rounds.forEach((r, ki) => {
      const ds = prepareRound(x, roundEvents(r) as MjaiEvent[], SEAT);
      const os = outs.filter((o) => o.ki === ki);
      ds.forEach((d, i) => {
        const used = new Set(d.legal.map((m) => pxrIndex(m, d.kind === 'react')));
        expect([...used].reduce((s, k) => s + os[i].p[k], 0)).toBeCloseTo(1, 2);
      });
    });
  });
  it('局ごとの解析にすると、牌譜と合い、推奨打牌は確率がいちばん高い牌になり、他家の聴牌率が付く', () => {
    let n = 0;
    rounds.forEach((r, ki) => {
      const evs = roundEvents(r) as MjaiEvent[];
      const sum = pxrSummary(evs, prepareRound(x, evs, SEAT), outs.filter((o) => o.ki === ki), SEAT, names);
      expect(sum.types).toEqual(['pxr・jandemy']);
      expect(sum.kyokus).toHaveLength(1);
      // Miai だけの数え方（1%未満の悪手）は付けない
      expect(sum.kyokus[0].tally).toBeUndefined();
      expect([...sum.kyokus[0].decisions, ...sum.kyokus[0].calls!].some((d) => 'bad' in d)).toBe(false);
      expect(analysisFit(sum.kyokus[0], r).ok).not.toBe(false);
      for (const d of sum.kyokus[0].decisions) {
        n++;
        expect(d.seat).toBe(SEAT);
        expect(d.others!.map((o) => o.seat)).toEqual([2, 3, 0]);
        const best = Object.entries(d.dist![0]).sort((a, b) => b[1] - a[1])[0][0];
        if ((d.riichi[0] ?? 0) < 0.01) expect(d.pred[0]!.replace('r', '')).toBe(best);
        expect(d.miai?.[0] ?? null).toBeNull(); // 期待値・和了率は出さない
      }
    });
    expect(n).toBeGreaterThan(90);
  });
  it('行動の番号：赤五・槓・鳴き・ロンとツモ', () => {
    const i = (type: string, o: object = {}, react = false) => pxrIndex({ type, ...o }, react);
    expect([i('dahai', { pai: '1m' }), i('dahai', { pai: 'C' }), i('dahai', { pai: '5pr' }), i('reach', { pai: '5sr' })]).toEqual([0, 33, 35, 73]);
    expect([i('ankan', { consumed: ['5m', '5m', '5m', '5mr'] }), i('kakan', { pai: 'E' })]).toEqual([78, 101]);
    expect([i('hora'), i('hora', {}, true), i('none'), i('daiminkan', { pai: 'E' })]).toEqual([108, 111, 110, 112]);
    const chi = (pai: string, ...consumed: string[]) => i('chi', { pai, consumed }, true);
    expect([chi('3m', '4m', '5m'), chi('4m', '3m', '5mr'), chi('7s', '5sr', '6s')]).toEqual([113, 116, 118]);
    expect([i('pon', { pai: '5p', consumed: ['5p', '5p'] }), i('pon', { pai: '5p', consumed: ['5p', '5pr'] })]).toEqual([119, 120]);
  });
  it('立直は「立直」1つにまとめ、宣言牌は立直の中での割合にする', () => {
    const evs = [{ type: 'start_kyoku' }, { type: 'tsumo', actor: 0, pai: '1m' }, { type: 'reach', actor: 0 }, { type: 'dahai', actor: 0, pai: '9p', tsumogiri: false }] as MjaiEvent[];
    const cut = (type: string, pai: string) => ({ type, pai, tsumogiri: false });
    const d: PxrDecision = { event: 2, kind: 'draw', move: cut('reach', '9p'), legal: [cut('dahai', '9p'), cut('dahai', 'E'), cut('reach', '9p'), cut('reach', 'E')] };
    const p = new Array(121).fill(0);
    p[17] = 0.1; p[27] = 0.1; p[37 + 17] = 0.6; p[37 + 27] = 0.2;
    const r = pxrReview(evs, [d], [{ p, ten: [0, 0, 0], wait: new Array(102).fill(0) }], 0, names).decisions;
    expect(r.map((z) => z.at)).toEqual([1, 2]);
    expect(r[0].options[0].event.type).toBe('reach');
    expect(r[0].options[0].p).toBeCloseTo(0.8);
    expect(r[0].played).toBe(0);
    expect(r[1].options.map((o) => [o.event.pai, Math.round(o.p * 100)])).toEqual([['9p', 75], ['E', 25]]);
  });
  it('他家の聴牌率：席の並びと、危険度（聴牌率が低い家ほど小さい）', () => {
    const wait = new Array(102).fill(0); wait[34 + 2] = 0.2; wait[34 + 5] = 0.1; wait[8] = 0.3;
    const o = pxrOthers({ p: [], ten: [0.1, 0.9, 0], wait }, 3);
    expect(o.map((z) => [z.seat, z.tenpai])).toEqual([[0, 0.1], [1, 0.9], [2, 0]]);
    expect(o.map((z) => z.danger)).toEqual([{ '9m': 0.1 }, { '3m': 0.9, '6m': 0.45 }, {}]);
  });
  it('NAGAの聴牌率があれば、取り込んだ順によらずNAGAを出す', () => {
    const d = (by?: 'pxr'): NagaDecision => ({ seat: 0, discardIndex: 0, real: '1m', pred: ['1m'], realP: [1], top: [[]], riichi: [null], others: [{ seat: 1, tenpai: by ? 0.2 : 0.7, danger: {}, by }] });
    const a = { reportId: 'a', types: ['pxr・jandemy'], kyoku: { kyoku: 0, honba: 0, decisions: [d('pxr')] } };
    const b = { reportId: 'b', types: ['ニシキ'], kyoku: { kyoku: 0, honba: 0, decisions: [d()] } };
    for (const list of [[a, b], [b, a]]) expect(mergeNaga(list)!.kyoku.decisions[0].others![0].tenpai).toBe(0.7);
  });
});
