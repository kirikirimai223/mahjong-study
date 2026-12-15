// 写真から入れた局で、エディタの操作（副露を消す・入れ直す、河に入れる・消す・差し替える）を無作為に繰り返しても、
// 約束（core/tiles.ts の invariantErrors）と「手牌と副露を合わせた牌は変わらない」が崩れず、元に戻せば元の局になるかを見る。
import { describe, expect, it } from 'vitest';
import { parseTenhou } from '../src/core/tenhou';
import { logToBoard, reconstruct, seededRandom, sortTiles } from '../src/core/board';
import { diagnose } from '../src/core/diagnose';
import { currentHand, invariantErrors, meldHandTiles, remainingAt } from '../src/core/tiles';
import type { Meld, Seat, Tile } from '../src/core/types';
import { editorFromDraft } from '../src/lib/photoBoard';
import type { EditorData } from '../src/editor/main';
// @ts-expect-error 画面側の JS モジュール
import * as ops from '../src/editor/ops.js';
import { photoOf } from './photoFixture';
import { SAMPLE_URL, KAN_URL, RINSHAN_URL } from './fixtures';

type St = { seats: { haipai: Tile[]; river: { tile: Tile; calledBy?: Seat }[]; melds: Meld[]; hand: Tile[] }[]; [k: string]: unknown };
const CASES = [['南三局（チー・立直・ロン）', SAMPLE_URL], ['四槓子', KAN_URL], ['嶺上開花', RINSHAN_URL]] as const; // 槍槓は写真からは組めない（photo-board の制限）

/** 写真から入れて、全員の開始時の手牌も入れた局（エディタの state と同じ形） */
function photoState(url: string): St {
  const log = parseTenhou(url);
  const board = logToBoard(log);
  const base: EditorData = { me: 0, names: [...log.meta.names], rule: log.meta.rule, setup: { ...board.setup }, seats: [], result: { kind: 'none' } };
  const { data } = editorFromDraft(photoOf(board), base, seededRandom(1));
  const st = structuredClone(data) as unknown as St;
  st.seats.forEach((b, s) => { b.haipai = [...log.seats[s].haipai]; });
  return st;
}
const concealed = (st: St) => st.seats.map((b) => sortTiles([...b.hand, ...meldHandTiles(b.melds)]));
const errorsOf = (st: St) => diagnose(ops.boardOf(st), ['a', 'b', 'c', 'd']).filter((i) => i.level !== 'warn');
const norm = (st: St) => JSON.stringify(st.seats.map((b) => ({
  river: b.river, hand: sortTiles([...b.hand]),
  melds: b.melds.filter((m) => m.kind !== 'kakan').map((m) => JSON.stringify(m)).sort(),
})));
/** エディタの commit と同じ順：前を取って、操作して、副露の差を手牌に合わせる */
function edit(st: St, fn: (st: St) => void) {
  const before = ops.beforeEdit(st);
  fn(st);
  ops.afterEdit(st, before);
}

describe.each(CASES)('写真から入れた局の操作を無作為に繰り返す：%s', (_n, url) => {
  it('最初から矛盾がなく、今の手牌に「?」が出ない', () => {
    const st = photoState(url);
    expect(invariantErrors(ops.boardOf(st))).toEqual([]);
    expect(errorsOf(st)).toEqual([]);
    st.seats.forEach((b) => expect(currentHand(ops.boardOf(st).seats[st.seats.indexOf(b)]).unknown).toBe(0));
  });

  it.each([1, 2, 3, 4, 5, 6, 7, 8])('種 %i：約束が崩れず、元に戻すと元の局になる', (seed) => {
    const st = photoState(url);
    const start = norm(st);
    const keep = concealed(st);
    const random = seededRandom(seed * 101);
    const pick = <T,>(a: T[]) => a[Math.floor(random() * a.length)];
    const removed: { by: Seat; meld: Meld }[] = [];
    for (let step = 0; step < 40; step++) {
      const calls = st.seats.flatMap((b, s) => b.melds.map((m, i) => ({ s: s as Seat, i, m })))
        .filter(({ m, s }) => m.kind !== 'ankan' && m.kind !== 'kakan' && !st.seats[s].melds.some((k) => k.kind === 'kakan' && st.seats[s].melds[k.ponIndex] === m));
      const op = pick(['unmeld', 'remeld', 'insdel', 'replace'] as const);
      if (op === 'unmeld' && calls.length) {
        const { s, i, m } = pick(calls);
        edit(st, (x) => ops.removeCall(x, s, i));
        removed.push({ by: s, meld: m });
      } else if (op === 'remeld' && removed.length) {
        const k = Math.floor(random() * removed.length);
        const { by, meld } = removed.splice(k, 1)[0];
        if (meld.kind === 'ankan' || meld.kind === 'kakan') continue;
        edit(st, (x) => ops.addCall(x, by, meld.from, meld.riverIndex, meld.kind, meld.own));
      } else if (op === 'insdel') {
        // 河に1枚入れて、すぐ消す（入れ忘れの直しの途中）：パレットで選べる牌だけを入れる
        const s = Math.floor(random() * 4) as Seat;
        const idx = Math.floor(random() * (st.seats[s].river.length + 1));
        const t = pick([11, 19, 21, 29, 31, 39, 41, 45, 47]);
        if (remainingAt(ops.boardOf(st), t, { kind: 'river', seat: s, mode: 'before', idx }) <= 0) continue;
        edit(st, (x) => ops.insertRiver(x, s, idx, { tile: t }));
        expect(invariantErrors(ops.boardOf(st))).toEqual([]);
        edit(st, (x) => ops.deleteRiver(x, s, idx));
      } else if (op === 'replace') {
        // 河の牌を差し替えて、元に戻す（読み違いの直し）
        const s = Math.floor(random() * 4) as Seat;
        if (!st.seats[s].river.length) continue;
        const idx = Math.floor(random() * st.seats[s].river.length);
        const old = st.seats[s].river[idx].tile;
        const t = pick([12, 18, 22, 28, 32, 38, 42, 46]);
        if (remainingAt(ops.boardOf(st), t, { kind: 'river', seat: s, mode: 'replace', idx }) <= 0) continue;
        edit(st, (x) => ops.replaceRiver(x, s, idx, t));
        expect(invariantErrors(ops.boardOf(st))).toEqual([]);
        edit(st, (x) => ops.replaceRiver(x, s, idx, old));
      }
      expect(invariantErrors(ops.boardOf(st)), `${step}手目（${op}）`).toEqual([]);
      expect(concealed(st), `${step}手目（${op}）：手牌と副露を合わせた牌`).toEqual(keep);
    }
    // 消した副露を入れ直すと、元の局に戻り、矛盾もなく天鳳形式に組める
    for (const { by, meld } of removed) {
      if (meld.kind === 'ankan' || meld.kind === 'kakan') continue;
      edit(st, (x) => ops.addCall(x, by, meld.from, meld.riverIndex, meld.kind, meld.own));
    }
    expect(norm(st)).toBe(start);
    expect(errorsOf(st)).toEqual([]);
    expect(() => reconstruct(ops.boardOf(st), { random: seededRandom(3) })).not.toThrow();
  });
});
