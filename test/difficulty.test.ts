import { describe, expect, it } from 'vitest';
import { aiSite, gameDifficulty, kyokuDifficulty, seatDifficulty, stars } from '../src/lib/difficulty';
import type { NagaDecision, NagaKyoku } from '../src/lib/naga';

/** 2タイプのAIの打牌。preds：タイプごとの1番手、p：1番手の推奨度 */
const dec = (seat: number, discardIndex: number, preds: (string | null)[], p = 0.6): NagaDecision => ({
  seat, discardIndex, real: preds[0] ?? '1m', pred: preds, realP: preds.map(() => p),
  top: preds.map((t) => (t ? [{ tile: t, p }] : [])), riichi: preds.map(() => null),
});
const kyokuOf = (decisions: NagaDecision[]): NagaKyoku => ({ kyoku: 0, honba: 0, decisions });

describe('局の難しさ', () => {
  it('レポートIDからAIを見分ける', () => {
    expect([aiSite('abc123'), aiSite('gokujan:1'), aiSite('miai:x'), aiSite('epsilon:u'), aiSite('epsilon-drive:d')]).toEqual(['NAGA', '極雀', 'Miai', 'epsilon', 'epsilon']);
  });
  it('AIの1番手が割れた打牌の割合で★を付ける（赤五は普通の五として比べる）', () => {
    const k = kyokuOf([
      dec(0, 0, ['1m', '1m']), dec(0, 1, ['5p', '5pr']), dec(0, 2, ['E', 'S']), dec(0, 3, ['2s', '2s']),
      dec(0, 4, ['3m', '3m']), dec(0, 5, ['9p', '9p']), dec(0, 6, ['C', 'C']), dec(0, 7, ['N', 'N']),
      dec(1, 0, ['1m', '2m']), dec(1, 1, ['1m', '2m']), dec(1, 2, ['1m', '2m']), dec(1, 3, ['1m', '2m']),
    ]);
    expect(seatDifficulty(k, 0)).toEqual({ seat: 0, n: 8, split: 1, level: 1 });
    expect(seatDifficulty(k, 1)).toEqual({ seat: 1, n: 4, split: 4, level: 5 });
  });
  it('迷いようのない打牌（AIがそろって98%以上）と、1つのタイプしか答えていない打牌は数えない', () => {
    const k = kyokuOf([
      dec(0, 0, ['1m', '2m']), dec(0, 1, ['1m', '1m']), dec(0, 2, ['1m', '1m']), dec(0, 3, ['1m', '1m']),
      dec(0, 4, ['7s', '7s'], 0.99), dec(0, 5, ['7s', '7s'], 0.99), dec(0, 6, ['7s', null]),
    ]);
    // 割れたのは 1/4（25%）→ ★2
    expect(seatDifficulty(k, 0)).toEqual({ seat: 0, n: 4, split: 1, level: 2 });
  });
  it('★の境目：20%・35%・50%・65%', () => {
    const levelAt = (split: number, n: number) =>
      seatDifficulty(kyokuOf(Array.from({ length: n }, (_, i) => dec(0, i, i < split ? ['1m', '2m'] : ['1m', '1m']))), 0)!.level;
    expect([levelAt(3, 20), levelAt(4, 20), levelAt(7, 20), levelAt(10, 20), levelAt(13, 20), levelAt(20, 20)]).toEqual([1, 2, 3, 4, 5, 5]);
  });
  it('打牌が少ない家は出さない。2つ以上のAIにかけた局でなければ出さない', () => {
    const k = kyokuOf([dec(0, 0, ['1m', '2m']), dec(0, 1, ['1m', '2m']), dec(0, 2, ['1m', '2m'])]);
    expect(seatDifficulty(k, 0)).toBeNull();
    const k2 = kyokuOf(Array.from({ length: 6 }, (_, i) => dec(2, i, ['1m', '2m'])));
    expect(kyokuDifficulty({ types: ['ニシキ', 'アナンタ'], kyoku: k2, sites: ['NAGA'] })).toBeNull();
    expect(kyokuDifficulty({ types: ['ニシキ', 'Mortal'], kyoku: k2 })).toBeNull();
    const all = kyokuDifficulty({ types: ['ニシキ', 'Mortal'], kyoku: k2, sites: ['NAGA', '極雀'] })!;
    expect(all.map((d) => d?.level ?? null)).toEqual([null, null, 5, null]);
  });
  it('★の表示', () => {
    expect(stars(3)).toBe('★★★☆☆');
  });
});

describe('半荘全体の難しさ', () => {
  const ai = (decisions: NagaDecision[], sites = ['NAGA', 'Miai']) => ({ types: ['ニシキ', 'Miai'], kyoku: kyokuOf(decisions), sites });
  const many = (seat: number, split: number, n: number) => Array.from({ length: n }, (_, i) => dec(seat, i, i < split ? ['1m', '2m'] : ['1m', '1m']));

  it('2つ以上のAIにかけた局の打牌をまとめて★を付ける（1つのAIだけの局と、解析の無い局は数えない）', () => {
    const g = gameDifficulty([
      ai([...many(0, 1, 5), ...many(1, 3, 3)]),
      ai([...many(0, 2, 5), ...many(1, 0, 3)]),
      ai(many(0, 5, 5), ['NAGA']),
      null,
    ])!;
    // 家0：3/10（30%）→ ★2。家1：3/6（50%）→ ★4。家2・3：打牌なし
    expect(g.seats.map((d) => d && { n: d.n, split: d.split, level: d.level })).toEqual([
      { n: 10, split: 3, level: 2 }, { n: 6, split: 3, level: 4 }, null, null,
    ]);
    // 4人まとめて：6/16（37.5%）→ ★3
    expect(g.all).toEqual({ n: 16, split: 6, level: 3 });
    expect([g.kyoku, g.total]).toEqual([2, 4]);
  });
  it('局ごとには打牌が少なくても、半荘でまとめて足りれば出す', () => {
    const g = gameDifficulty([ai(many(0, 2, 2)), ai(many(0, 2, 2))])!;
    expect(g.seats[0]).toEqual({ seat: 0, n: 4, split: 4, level: 5 });
  });
  it('2つ以上のAIにかけた局が無ければ出さない', () => {
    expect(gameDifficulty([ai(many(0, 3, 6), ['NAGA']), null])).toBeNull();
  });
});
