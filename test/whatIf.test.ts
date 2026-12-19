import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { MiaiResult } from '../src/lib/miai';
import { maskEvents, type MjaiEvent, type StepResult } from '../src/lib/mikiri';
import { decisionAt, handAt, seenCount, swapTile, whatIfRows } from '../src/lib/whatIf';

const site: MiaiResult = JSON.parse(gunzipSync(readFileSync(new URL('./miai-full-review.json.gz', import.meta.url))).toString());
const seat = site.review.seat;
const all = maskEvents(site.review.events as MjaiEvent[], seat);
const evs = all.slice(1, all.findIndex((e) => e.type === 'end_kyoku') + 1); // 東1局

describe('もしも局面', () => {
  it('何打目かの打牌から、その判断をした出来事（ツモ・鳴きの後）を探す', () => {
    const at = decisionAt(evs, seat, 0);
    expect(evs[at]).toMatchObject({ type: 'tsumo', actor: seat });
    // その次の自分の出来事が、その打牌
    expect(evs.slice(at + 1).find((e) => e.actor === seat)).toMatchObject({ type: 'dahai' });
    expect(decisionAt(evs, seat, 99)).toBe(-1);
  });

  it('その局面の手の牌：配牌から、ツモ・打牌・鳴きを順に反映する（ツモの後なので14枚から鳴いた分を引いた数）', () => {
    for (let i = 0; i < 6; i++) {
      const at = decisionAt(evs, seat, i);
      const melds = evs.slice(0, at + 1).filter((e) => e.actor === seat && ['chi', 'pon'].includes(e.type)).length;
      expect(handAt(evs, seat, at)).toHaveLength(14 - melds * 3);
    }
    const at0 = decisionAt(evs, seat, 0);
    const h = handAt(evs, seat, at0);
    expect(h.slice(0, 13).map((x) => x.pai)).toEqual((evs[0].tehais as string[][])[seat]);
    expect(h[13]).toEqual({ pai: evs[at0].pai, from: { at: at0 } });
  });

  it('配牌の牌を替えると配牌を、ツモった牌を替えるとそのツモを書き換える（元の出来事は変えない）', () => {
    const at = decisionAt(evs, seat, 0);
    const a = swapTile(evs, seat, at, 0, 'S');
    expect('events' in a).toBe(true);
    if (!('events' in a)) return;
    expect((a.events[0].tehais as string[][])[seat][0]).toBe('S');
    expect((evs[0].tehais as string[][])[seat][0]).not.toBe('S');
    const b = swapTile(evs, seat, at, 13, '9m');
    if (!('events' in b)) throw new Error(b.error);
    expect(b.events[at].pai).toBe('9m');
    expect(handAt(b.events, seat, at).map((x) => x.pai)).toContain('9m');
  });

  it('5枚目になる牌・2枚目の赤五には替えられない', () => {
    const at = decisionAt(evs, seat, 0);
    const h = handAt(evs, seat, at);
    // 手にある牌と同じ種類が4枚見えるようにする：その牌の見えている枚数を数え、足りない分だけ手の別の牌をその牌にする
    const target = h[0].pai.replace(/r$/, '');
    let cur = evs;
    let n = seenCount(cur, seat, at, target);
    let i = 1;
    while (n < 4) {
      const r = swapTile(cur, seat, at, i++, target);
      if (!('events' in r)) throw new Error(r.error);
      cur = r.events;
      n = seenCount(cur, seat, at, target);
    }
    const bad = swapTile(cur, seat, at, h.length - 1, target);
    expect('error' in bad && bad.error).toMatch(/4枚まで/);
    const red = swapTile(evs, seat, at, 1, '5mr');
    if (!('events' in red)) throw new Error(red.error);
    const red2 = swapTile(red.events, seat, at, 2, '5mr');
    expect('error' in red2 && red2.error).toMatch(/赤五は1枚/);
  });

  it('結果の一覧：手出し・ツモ切りはまとめ、立直して打つ牌は「reach:牌」にする', () => {
    const r: StepResult = {
      acted: true, value_probs: [1], temperature: 0.001,
      top_k: [
        { prob: 0.35, mjai: { type: 'dahai', pai: '5m', tsumogiri: false }, outcome: Array(32).fill(0.01) },
        { prob: 0.1, mjai: { type: 'dahai', pai: '5mr', tsumogiri: true } },
        { prob: 0.55, mjai: { type: 'reach_dahai', pai: '9p', tsumogiri: false } },
      ],
    };
    const rows = whatIfRows(r, 'C');
    expect(rows.map((x) => x.key)).toEqual(['reach:9p', 'dahai:5m']);
    expect(rows[1].p).toBeCloseTo(0.45);
    expect(rows[1].win).toBeCloseTo(0.18);
    expect(rows[0].ev).not.toBeNull();
  });
});
