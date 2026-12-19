import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { extractMiai, miaiEval, miaiTypeName, type MiaiResult } from '../src/lib/miai';
import { mergeNaga, type MiaiEval, type NagaSummary } from '../src/lib/naga';
import { attackRows, cardZoom, dealInCost, defenceRows, evText, isBlankTap, lossText, miaiType, rate } from '../src/lib/miaiLook';

// 実際のMiaiの解析結果（期待値・和了率・放銃率つき。東1・東2局だけに縮め、ほぼ選ばない選択肢は省いてある）
const full: MiaiResult = JSON.parse(gunzipSync(readFileSync(new URL('./miai-full-review.json.gz', import.meta.url))).toString());
// 前に取り込んだ形（選択肢の確率だけ）
const old: MiaiResult = JSON.parse(gunzipSync(readFileSync(new URL('./miai-review.json.gz', import.meta.url))).toString());
const first = (s: NagaSummary) => s.kyokus[0].decisions;

describe('Miaiの詳しい評価（Miai風の画面のもと）', () => {
  const ds = first(extractMiai(full));
  it('打牌の判断ごとに、第一候補・実際・期待値・和了率・放銃率が付く', () => {
    expect(ds.every((d) => d.miai?.[0])).toBe(true);
    // 南家の6打目：Miai は 7萬（E[V] 3.73pt）、実際は 5索（3.64pt）
    const m = ds.find((d) => d.discardIndex === 5)!.miai![0]!;
    expect(m.pick).toBe('7m');
    expect(m.real).toBe('5s');
    expect(m.ev['7m']).toBeCloseTo(3.73);
    expect(m.ev['5s']).toBeCloseTo(3.64);
    // 和了率は [リーチ, ダマ, 副露] × 打点6段階（0〜1）
    expect(m.atk['7m']).toHaveLength(3);
    expect(m.atk['7m'].every((g) => g.length === 6)).toBe(true);
    expect(m.atk['7m'][2][2]).toBeCloseTo(0.145);
    // 放銃率は手牌の牌ごと、[上家, 対面, 下家] × 6段階
    expect(Object.keys(m.def)).toContain('7m');
    expect(m.def['7m']).toHaveLength(3);
  });
  it('放銃率の列：元の並び（下家から順）を、上家・対面・下家に並べ替える', () => {
    const d = { at: 1, played: 0, options: [{ event: { type: 'dahai', actor: 1, pai: '1m' }, p: 1, classes: [], reward: 0 }] };
    const risk = { at: 1, tiles: [{ pai: '1m', seats: [[100, 0, 0, 0, 0, 0], [0, 200, 0, 0, 0, 0], [0, 0, 300, 0, 0, 0]] }] };
    const m = miaiEval(d as never, risk, 1, 4)!;
    // 南家(1)から見て：seats[0]＝西家＝下家、seats[1]＝北家＝対面、seats[2]＝東家＝上家
    expect(m.def['1m'][0]![2]).toBeCloseTo(0.03);
    expect(m.def['1m'][1]![1]).toBeCloseTo(0.02);
    expect(m.def['1m'][2]![0]).toBeCloseTo(0.01);
  });
  it('同じ牌の手出しとツモ切りは1つにまとめる（確率は足し、和了率は確率の重みで平均、期待値は上の方）', () => {
    const c = (v: number) => Array.from({ length: 18 }, () => v);
    const d = { at: 1, played: 2, options: [
      { event: { type: 'dahai', actor: 0, pai: '5m', tsumogiri: false }, p: 0.6, classes: c(1000), reward: 120 },
      { event: { type: 'reach', actor: 0 }, p: 0.1, classes: c(3000), reward: 110 },
      { event: { type: 'dahai', actor: 0, pai: '5mr', tsumogiri: true }, p: 0.3, classes: c(4000), reward: 100 },
    ] };
    const m = miaiEval(d as never, undefined, 0, 4)!;
    expect(m.pick).toBe('5m');
    expect(m.real).toBe('5m');
    expect(m.p).toEqual({ '5m': 0.9, reach: 0.1 });
    expect(m.ev['5m']).toBeCloseTo(1.2);
    expect(m.atk['5m'][0][0]).toBeCloseTo((0.6 * 1000 + 0.3 * 4000) / 0.9 / 10000);
    expect(m.ev.reach).toBeCloseTo(1.1);
  });
  it('前に取り込んだ形（期待値などが無い）には付けない', () => {
    expect(first(extractMiai(old)).some((d) => d.miai)).toBe(false);
  });
  it('ほかのAIと合わせても、Miai のタイプの位置に残る', () => {
    const miai = extractMiai(full);
    const other: NagaSummary = { reportId: 'naga:x', types: ['ニシキ'], kyokus: [{ ...miai.kyokus[0], decisions: miai.kyokus[0].decisions.map((d) => ({ ...d, miai: undefined })) }] };
    const merged = mergeNaga([{ ...other, kyoku: other.kyokus[0] }, { ...miai, kyoku: miai.kyokus[0] }])!;
    const d = merged.kyoku.decisions.find((x) => x.discardIndex === 5)!;
    expect(d.miai).toHaveLength(2);
    expect(d.miai![0]).toBeNull();
    expect(d.miai![1]!.pick).toBe('7m');
    // 基準がニシキでも、Miai風の画面は Miai の評価を使う
    expect(miaiType(d, 0)).toBe(1);
    expect(miaiType(d, 1)).toBe(1);
    expect(miaiType({ ...d, miai: undefined }, 0)).toBe(-1);
  });
});

describe('Miai風の表の並べ方と書き方', () => {
  const z = [0, 0, 0, 0, 0, 0];
  const m: MiaiEval = {
    pick: '1m', real: '9p',
    p: { '1m': 0.6, '2m': 0.25, '3m': 0.1, '9p': 0.001, E: 0.049 },
    ev: { '1m': 1.2, '9p': 0.4 },
    atk: { '1m': [z, z, [0, 0.1, 0, 0, 0, 0]], '2m': [z, z, z], '3m': [z, z, z], '9p': [z, z, z], E: [z, [0, 0.3, 0, 0, 0, 0], z] },
    def: {
      '1m': [[0, 0, 0, 0.1, 0, 0], null, null], '2m': [z, z, z], '3m': [[0.05, 0, 0, 0, 0, 0], z, z],
      '9p': [[0, 0, 0, 0, 0, 0.2], z, z], E: [z, z, z], '5s': [z, z, [0.02, 0, 0, 0, 0, 0]],
    },
  };
  it('放銃の失点の見込み（放銃率×打点）。合計1%未満は0', () => {
    expect(dealInCost(m.def['1m'])).toBeCloseTo(800);
    expect(dealInCost([[0.001, 0.001, 0, 0, 0, 0]])).toBe(0);
  });
  it('守備：失点の見込みが小さい順（同じなら選ぶ確率の高い順）。実際の牌は必ず入れる', () => {
    expect(defenceRows(m, 5)).toEqual(['2m', 'E', '5s', '3m', '9p']);
    expect(defenceRows(m, 6)).toEqual(['2m', 'E', '5s', '3m', '1m', '9p']);
  });
  it('攻撃：選ぶ確率が1%以上を高い順、その後は和了率の高い順。実際の牌は必ず入れる', () => {
    expect(attackRows(m, 3)).toEqual(['1m', '2m', '9p']);
    expect(attackRows(m, 6)).toEqual(['1m', '2m', '3m', 'E', '9p']);
  });
  it('数字の書き方', () => {
    expect(rate(0.004)).toBe('<1%');
    expect(rate(0.146)).toBe('15%');
    expect(rate(null)).toBe('―');
    expect(evText(-1.83)).toBe('−1.8');
    expect(evText(3.73)).toBe('+3.7');
    expect(evText(0.02)).toBe('0.0');
    expect(lossText(-0.09)).toBe('▲0.1');
  });
});

describe('Miai風の画面の操作', () => {
  it('一致・不一致のカードを押すと、その手の放銃率・和了率を両方の表で開き、もう一度押すと閉じる', () => {
    const z = cardZoom(null, '9m');
    expect(z).toEqual({ kind: 'both', key: '9m', col: null });
    expect(cardZoom(z, '9m')).toBeNull();
    // 別のカードを押したら、そちらに切り替える
    expect(cardZoom(z, 'E')).toEqual({ kind: 'both', key: 'E', col: null });
    // 表の内訳を開いていても、カードを押したらカードの手の合計にする
    expect(cardZoom({ kind: 'def', key: '9m', col: 1 }, '9m')).toEqual({ kind: 'both', key: '9m', col: null });
  });

  it('卓・評価欄の何もないところを押したときだけ、次の手番へ進む', () => {
    // closest に渡された選び方のうち、当てはまるものを決めた、にせの要素
    const el = (...hits: string[]) => ({ closest: (sel: string) => (sel.split(',').some((x) => hits.includes(x.trim())) ? {} : null) });
    expect(isBlankTap(el('.rtable'))).toBe(true);
    expect(isBlankTap(el('.miai-look'))).toBe(true);
    // ボタン・開いた内訳・選ぶ欄の上では進まない
    expect(isBlankTap(el('.miai-look', 'button'))).toBe(false);
    expect(isBlankTap(el('.miai-look', '[role="dialog"]'))).toBe(false);
    expect(isBlankTap(el('.miai-look', 'select'))).toBe(false);
    // 局面の切り替えボタンの並びなど、卓と評価欄の外では進まない
    expect(isBlankTap(el())).toBe(false);
    // 文字を選んでいる途中は進まない
    expect(isBlankTap(el('.rtable'), true)).toBe(false);
    expect(isBlankTap(null)).toBe(false);
  });

  it('解析の名前に、どのMiai（モデル）かと方針を入れる', () => {
    expect(miaiTypeName('Miai C', 'avoid_fourth')).toBe('Miai C（ラス回避）');
    expect(miaiTypeName('B', 'standard')).toBe('Miai B');
    expect(miaiTypeName(undefined, 'avoid_fourth')).toBe('Miai（ラス回避）');
    expect(miaiTypeName('', '')).toBe('Miai');
    expect(extractMiai(full).types).toEqual(['Miai C（ラス回避）']);
  });
});
