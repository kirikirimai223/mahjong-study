import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MjaiEvent } from '../src/lib/mikiri';
import { NO_EDITS } from '../src/lib/whatIf';
import { loadWhatIf, MAX_SAVED, saveResult, saveWhatIf, whatIfKey, type Eval, type Pattern, type SavedWhatIf } from '../src/lib/whatIfStore';

const store = new Map<string, string>();
const setItem = vi.fn((k: string, v: string) => { store.set(k, v); });
vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem, removeItem: (k: string) => { store.delete(k); } });
beforeEach(() => { store.clear(); setItem.mockClear(); });

const res: Eval = { rows: [{ key: 'dahai:9p', p: 0.8, ev: -1.5, win: 0.2 }], ms: 100, backend: 'wasm' };
const edited: Pattern = { id: 1, edits: { ...NO_EDITS, tiles: { 'h:0': 'S' } }, res: null };
const saved = (p: Partial<SavedWhatIf> = {}): SavedWhatIf => ({ patterns: [edited], curId: 1, bot: 'C', orig: res, ...p });

describe('もしも局面の保存', () => {
  it('変え方・選んでいるパターン・モデル・結果を、局面ごとに残す', () => {
    const x = saved({ patterns: [edited, { id: 3, edits: NO_EDITS, res }], curId: 3, bot: 'A' });
    saveWhatIf('a', x);
    expect(loadWhatIf('a')).toMatchObject(x);
    expect(loadWhatIf('b')).toBeNull();
  });

  it('何も変えていなければ残さず、元に戻したら消す', () => {
    const none = saved({ patterns: [{ id: 1, edits: NO_EDITS, res: null }] });
    saveWhatIf('a', none);
    expect(setItem).not.toHaveBeenCalled();
    saveWhatIf('a', saved());
    saveWhatIf('a', none);
    expect(loadWhatIf('a')).toBeNull();
  });

  it('決まった数を超えたら、古い局面から消す', () => {
    for (let i = 0; i <= MAX_SAVED; i++) saveWhatIf(`k${i}`, saved(), i);
    expect(loadWhatIf('k0')).toBeNull();
    expect(loadWhatIf('k1')).not.toBeNull();
    expect(loadWhatIf(`k${MAX_SAVED}`)).not.toBeNull();
  });

  it('後から届いた結果は、変え方とモデルが同じときだけ足す', () => {
    saveWhatIf('a', saved());
    saveResult('a', 'B', edited, res);
    saveResult('a', 'C', { ...edited, edits: { ...NO_EDITS, tiles: { 'h:0': 'W' } } }, res);
    saveResult('b', 'C', edited, res);
    expect(loadWhatIf('a')!.patterns[0].res).toBeNull();
    expect(loadWhatIf('b')).toBeNull();
    saveResult('a', 'C', edited, res);
    expect(loadWhatIf('a')!.patterns[0].res).toEqual(res);
  });

  it('壊れた保存や、保存できない端末でも落ちない', () => {
    store.set('whatif:1', '{');
    expect(loadWhatIf('a')).toBeNull();
    setItem.mockImplementationOnce(() => { throw new Error('QuotaExceededError'); });
    expect(() => saveWhatIf('a', saved())).not.toThrow();
  });

  it('局面の名前：その局面までの牌譜・席が同じなら同じ、違えば別。後の出来事は関係しない', () => {
    const evs = [{ type: 'start_kyoku' }, { type: 'tsumo', actor: 0, pai: '1m' }, { type: 'dahai', actor: 0, pai: '1m' }] as MjaiEvent[];
    const k = whatIfKey(evs, 0, 1, false);
    expect(whatIfKey(evs.slice(0, 2), 0, 1, false)).toBe(k);
    expect(whatIfKey([evs[0], { ...evs[1], pai: '2m' }], 0, 1, false)).not.toBe(k);
    expect(whatIfKey(evs, 1, 1, false)).not.toBe(k);
    expect(whatIfKey(evs, 0, 2, false)).not.toBe(k);
  });
});
