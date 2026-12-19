import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractMiai, miaiTenhou, type MiaiResult } from '../src/lib/miai';
import { dangerRow, dangerSeats, localTypeName, maskEvents, optionValues, seatRoundEvents, splitRounds, toggleBot, stepsToReview, stepsToSummary, wantsOutcome, type MjaiEvent, type StepResult } from '../src/lib/mikiri';

// Miai のサイトの解析結果（東1・東2）と、同じ出来事を Mikiri（公開版の重み riichi-4p-2612・Miai C・上位32手）に
// 1つずつ送ったときの結果（席から見えない牌は ? にした。outcome 付き）
const site: MiaiResult = JSON.parse(gunzipSync(readFileSync(new URL('./miai-full-review.json.gz', import.meta.url))).toString());
const fx: { seat: number; bot: 'C'; results: StepResult[] } = JSON.parse(gunzipSync(readFileSync(new URL('./mikiri-steps.json.gz', import.meta.url))).toString());
const seat = site.review.seat;
const evs = maskEvents(site.review.events as MjaiEvent[], seat);

describe('Mikiri の結果を jandemy の解析にする', () => {
  it('ほかの家の配牌・ツモは ? にする（自分の分はそのまま）', () => {
    const st = evs[1] as { tehais: string[][] };
    expect(st.tehais[seat]).toEqual((site.review.events[1] as { tehais: string[][] }).tehais[seat]);
    expect(st.tehais[(seat + 1) % 4].every((x) => x === '?')).toBe(true);
    expect(evs.filter((e) => e.type === 'tsumo' && e.actor !== seat).every((e) => e.pai === '?')).toBe(true);
  });

  it('天鳳形式の局から作った出来事も、Miai の出来事と同じ（見えない牌を除いて）', () => {
    const j = miaiTenhou(site.review);
    const mine = seatRoundEvents(j.log[0] && { ...j, log: [j.log[0]] }, seat);
    const theirs = evs.slice(1, evs.findIndex((e) => e.type === 'end_kyoku') + 1);
    const key = (e: MjaiEvent) => `${e.type}:${e.actor ?? ''}:${e.pai ?? ''}`;
    expect(mine.map(key)).toEqual(theirs.map(key));
  });

  it('判断の数は Miai のサイトと同じで、どれも実際にしたことが選択肢にある', () => {
    const r = stepsToReview(evs, fx.results, seat, 'C', site.review.names);
    expect(r.decisions.map((d) => d.at)).toEqual(site.review.decisions.map((d) => d.at));
    for (const d of r.decisions) expect(d.played).toBeGreaterThanOrEqual(0);
    // 実際にしたことは、サイトと同じもの
    const ev = (d: { played: number; options: { event: { type: string; pai?: string } }[] }) => `${d.options[d.played].event.type}${(d.options[d.played].event.pai ?? '').replace('r', '')}`;
    expect(r.decisions.map(ev)).toEqual(site.review.decisions.map(ev));
  });

  it('いちばん上の候補は、サイトとほぼ同じ（25の判断のうち22以上）', () => {
    const r = stepsToReview(evs, fx.results, seat, 'C', site.review.names);
    const top = (d: { options: { event: { type: string; pai?: string } }[] }) => `${d.options[0].event.type}${d.options[0].event.pai ?? ''}`;
    const same = r.decisions.filter((d, i) => top(d) === top(site.review.decisions[i])).length;
    expect(same).toBeGreaterThanOrEqual(22);
  });

  it('期待値（pt の100倍）・和了率（1万分率）を付ける。最初の判断の北は、サイトの値（121）に近い', () => {
    const r = stepsToReview(evs, fx.results, seat, 'C', site.review.names);
    const d = r.decisions[0];
    expect(d.options[0].event.pai).toBe('N');
    expect(Math.abs((d.options[0].reward ?? 0) - 121)).toBeLessThan(10);
    expect(d.options[0].classes).toHaveLength(18);
    expect(d.options[0].classes!.every((x) => x >= 0 && x <= 10000)).toBe(true);
  });

  it('期待値の式：V + τ(log π(a) − Σ π log π)。確率が高い選択肢ほど高い', () => {
    const vs = optionValues({ acted: true, top_k: [{ prob: 0.75, mjai: null }, { prob: 0.25, mjai: null }], value_probs: [0.5, 0.5], temperature: 0.1 })!;
    const h = -(0.75 * Math.log(0.75) + 0.25 * Math.log(0.25));
    expect(vs[0]).toBeCloseTo(1.5 + 0.1 * (Math.log(0.75) + h), 6);
    expect(vs[0]).toBeGreaterThan(vs[1]);
    expect(optionValues({ acted: true, top_k: [] })).toBeNull();
  });

  it('放銃率：牌の行（赤五は34〜36）× ほかの家 × 打点6段階（放銃しないの分は除く）', () => {
    expect(dangerRow('1m')).toBe(0);
    expect(dangerRow('9s')).toBe(26);
    expect(dangerRow('C')).toBe(33);
    expect(dangerRow('5pr')).toBe(35);
    const td = { physical_tiles: 37, opponents: 3, classes: 7, probs: Array(37 * 3 * 7).fill(0) };
    td.probs[(2 * 3 + 1) * 7 + 3] = 0.0123; // 3m・対面・4000点
    expect(dangerSeats(td, 2)).toEqual([[0, 0, 0, 0, 0, 0], [0, 0, 123, 0, 0, 0], [0, 0, 0, 0, 0, 0]]);
  });

  it('局ごとの判断にして、振り返りで使う Miai の評価（期待値・和了率・放銃率）が付く', () => {
    const sum = stepsToSummary(evs, fx.results, seat, 'C', site.review.names);
    expect(sum.types).toEqual([localTypeName('C')]);
    expect(sum.types[0]).toBe('Miai C（ラス回避）・jandemy');
    expect(sum.reportId).toMatch(/^miai:jd-[0-9a-f]{8}$/);
    const ref = extractMiai(site);
    expect(sum.kyokus.map((k) => k.decisions.length)).toEqual(ref.kyokus.map((k) => k.decisions.length));
    const d = sum.kyokus[0].decisions.find((x) => x.seat === seat)!;
    expect(d.miai?.[0]?.ev).toBeTruthy();
    expect(Object.keys(d.miai![0]!.def).length).toBeGreaterThan(0);
    // 鳴きの判断：サイトは確率が0の選択肢を省くので、鳴かないしか残らない判断は数えない。こちらは選択肢を残すので、その分多い
    expect(sum.kyokus.flatMap((k) => k.calls ?? []).length).toBeGreaterThanOrEqual(ref.kyokus.flatMap((k) => k.calls ?? []).length);
  });

  it('立直：「立直して打つ牌」の選択肢を、立直1つ（確率は合計）と、宣言の後の打牌の判断に分ける', () => {
    const ev: MjaiEvent[] = [
      { type: 'tsumo', actor: 0, pai: '1m' },
      { type: 'reach', actor: 0 },
      { type: 'dahai', actor: 0, pai: '9p', tsumogiri: false },
      { type: 'reach_accepted', actor: 0 },
    ];
    const steps: StepResult[] = [{
      acted: true, value_probs: [1], temperature: 0.002,
      top_k: [
        { prob: 0.5, mjai: { type: 'reach_dahai', actor: 0, pai: '9p', tsumogiri: false } },
        { prob: 0.2, mjai: { type: 'reach_dahai', actor: 0, pai: '1m', tsumogiri: true } },
        { prob: 0.3, mjai: { type: 'dahai', actor: 0, pai: '9p', tsumogiri: false } },
      ],
    }];
    const r = stepsToReview(ev, steps, 0, 'A', ['a', 'b', 'c', 'd']);
    expect(r.decisions).toHaveLength(2);
    const [d0, d1] = r.decisions;
    expect(d0.at).toBe(0);
    expect(d0.options[0].event.type).toBe('reach');
    expect(d0.options[0].p).toBeCloseTo(0.7);
    expect(d0.options[d0.played].event.type).toBe('reach');
    expect(d1.at).toBe(1);
    expect(d1.options.map((o) => [o.event.type, o.event.pai])).toEqual([['dahai', '9p'], ['dahai', '1m']]);
    expect(d1.options[0].p).toBeCloseTo(0.5 / 0.7);
    expect(d1.played).toBe(0);
  });

  it('鳴かなかった・ロンしなかったときは「none」を実際にしたことにする', () => {
    const ev: MjaiEvent[] = [{ type: 'dahai', actor: 3, pai: '5s', tsumogiri: false }, { type: 'tsumo', actor: 0, pai: '?' }];
    const steps: StepResult[] = [{ acted: true, top_k: [{ prob: 0.9, mjai: { type: 'pon', actor: 0, target: 3, pai: '5s', consumed: ['5s', '5s'] } }, { prob: 0.1, mjai: { type: 'none' } }] }];
    const r = stepsToReview(ev, steps, 0, 'B', ['a', 'b', 'c', 'd']);
    expect(r.decisions[0].options[r.decisions[0].played].event.type).toBe('none');
  });

  it('詳しい評価を付けるのは、自分のツモ・鳴きの後と、ほかの家の打牌・加槓だけ', () => {
    expect(wantsOutcome({ type: 'tsumo', actor: 1 }, 1)).toBe(true);
    expect(wantsOutcome({ type: 'tsumo', actor: 2 }, 1)).toBe(false);
    expect(wantsOutcome({ type: 'dahai', actor: 2 }, 1)).toBe(true);
    expect(wantsOutcome({ type: 'dahai', actor: 1 }, 1)).toBe(false);
  });
});

describe('東風戦・三人麻雀の見分け', () => {
  it('南場の局があれば半荘。ルールに「東」だけなら東風', async () => {
    const { eastOnlyOf, isSanma } = await import('../src/lib/mikiri');
    expect(eastOnlyOf([{ rule: { disp: '般南喰赤' }, log: [[[0, 0, 0]]] }])).toBe(false);
    expect(eastOnlyOf([{ rule: { disp: '般東喰赤' }, log: [[[2, 0, 0]]] }])).toBe(true);
    expect(eastOnlyOf([{ rule: { disp: '般東喰赤' }, log: [[[4, 0, 0]]] }])).toBe(false);
    expect(isSanma({ rule: { disp: '三般南喰赤' }, name: ['a', 'b', 'c', ''] })).toBe(true);
    expect(isSanma({ rule: { disp: '般南喰赤' }, name: ['a', 'b', 'c', 'd'] })).toBe(false);
  });
});

describe('局を分けて同時に解析する', () => {
  it('どの局もちょうど1つの組に入り、組の中は局の順', () => {
    const w = [30, 12, 25, 8, 20, 18, 27, 10];
    const g = splitRounds(w, 3);
    expect(g).toHaveLength(3);
    expect(g.flat().sort((a, b) => a - b)).toEqual(w.map((_, i) => i));
    for (const x of g) expect(x).toEqual([...x].sort((a, b) => a - b));
  });
  it('重さ（判断の数）がなるべく揃うように分ける', () => {
    const w = [30, 12, 25, 8, 20, 18, 27, 10];
    const loads = splitRounds(w, 3).map((x) => x.reduce((s, i) => s + w[i], 0));
    expect(Math.max(...loads) - Math.min(...loads)).toBeLessThanOrEqual(8);
  });
  it('局が組の数より少なければ、局の数だけの組にする', () => {
    expect(splitRounds([5, 9], 4)).toEqual([[1], [0]]);
    expect(splitRounds([], 3)).toEqual([]);
  });
});

describe('解析するモデルを複数選ぶ', () => {
  it('押すと加わり、もう一度押すと外れる。並びはいつも A・B・C の順', () => {
    expect(toggleBot(['C'], 'A')).toEqual(['A', 'C']);
    expect(toggleBot(['A', 'C'], 'B')).toEqual(['A', 'B', 'C']);
    expect(toggleBot(['A', 'B', 'C'], 'B')).toEqual(['A', 'C']);
    expect(toggleBot(['C'], 'C')).toEqual([]);
  });
});
