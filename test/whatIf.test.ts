import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { MiaiResult } from '../src/lib/miai';
import { maskEvents, type MjaiEvent, type StepResult } from '../src/lib/mikiri';
import { applyEdits, boardAt, countEdits, decisionAt, editCut, editMeld, editPoints, editTile, handAt, meldAt, meldChoices, meldTiles, minKyotaku, NO_EDITS, pointsAt, seenCount, sourceKey, tileChoices, whatIfRows, type MeldShape, type WhatIfEdits } from '../src/lib/whatIf';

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
    const hand = handAt(evs, seat, at);
    const put = (i: number, to: string) => applyEdits(evs, seat, at, editTile(evs, seat, NO_EDITS, sourceKey(hand[i]), to));
    const a = put(0, 'S');
    expect((a[0].tehais as string[][])[seat][0]).toBe('S');
    expect((evs[0].tehais as string[][])[seat][0]).not.toBe('S');
    const b = put(13, '9m');
    expect(b[at].pai).toBe('9m');
    expect(handAt(b, seat, at).map((x) => x.pai)).toContain('9m');
  });

  it('5枚目になる牌・2枚目の赤五には替えられない', () => {
    const at = decisionAt(evs, seat, 0);
    const h = handAt(evs, seat, at);
    const offOf = (ed: WhatIfEdits, key: string, pai: string) => tileChoices(evs, seat, at, ed, key).find((c) => c.pai === pai)!.off;
    // 手にある牌と同じ種類が4枚見えるようにする：足りない分だけ手の別の牌をその牌にする
    const target = h[0].pai.replace(/r$/, '');
    let ed = NO_EDITS;
    for (let i = 1; seenCount(applyEdits(evs, seat, at, ed), seat, at, target) < 4; i++) {
      expect(offOf(ed, sourceKey(h[i]), target)).toBe(false);
      ed = editTile(evs, seat, ed, sourceKey(h[i]), target);
    }
    expect(offOf(ed, sourceKey(h[h.length - 1]), target)).toBe(true);
    // 4枚のうちの1枚自身は、その牌のままにできる
    expect(offOf(ed, sourceKey(h[0]), target)).toBe(false);
    const red = editTile(evs, seat, NO_EDITS, sourceKey(h[1]), '5mr');
    expect(offOf(NO_EDITS, sourceKey(h[1]), '5mr')).toBe(false);
    expect(offOf(red, sourceKey(h[2]), '5mr')).toBe(true);
  });

  // 局の後ろの方の、自分の打牌の局面（河に牌が並んでいる）
  const last = (() => { let i = 0; while (decisionAt(evs, seat, i + 1) >= 0) i++; return decisionAt(evs, seat, i); })();

  it('卓：変える前の河・手・ドラ表示牌は、元の牌譜と同じ。鳴かれた牌は、1枚では変えられない（面子ごと変える）', () => {
    const b = boardAt(evs, seat, last, NO_EDITS);
    for (let s = 0; s < 4; s++) expect(b.rivers[s].map((x) => x.pai)).toEqual(evs.slice(0, last + 1).filter((e) => e.type === 'dahai' && e.actor === s).map((e) => e.pai));
    expect(b.hand.map((x) => x.pai)).toEqual(handAt(evs, seat, last).map((x) => x.pai));
    expect(b.doras[0].pai).toBe(evs[0].dora_marker);
    for (const x of b.rivers.flat()) expect(x.key === null).toBe(x.meld !== null);
  });

  it('ほかの家の河：牌と手出し・ツモ切りを変えると、その打牌だけが変わり、見えている枚数も変わる', () => {
    const b = boardAt(evs, seat, last, NO_EDITS);
    const x = b.rivers[(seat + 1) % 4].find((r) => r.key && !r.fixedCut)!;
    const to = tileChoices(evs, seat, last, NO_EDITS, x.key!).find((c) => !c.off && !c.pai.endsWith('r') && c.pai !== x.pai.replace('r', ''))!;
    const ed = editCut(evs, editTile(evs, seat, NO_EDITS, x.key!, to.pai), x.at, !x.tsumogiri);
    const now = applyEdits(evs, seat, last, ed);
    expect(now[x.at]).toMatchObject({ pai: to.pai, tsumogiri: !x.tsumogiri });
    expect(now.filter((e, i) => JSON.stringify(e) !== JSON.stringify(evs[i]))).toHaveLength(1);
    expect(seenCount(now, seat, last, to.pai)).toBe(to.seen + 1);
    expect(countEdits(evs, last, ed)).toBe(1);
    // 元の牌・元の切り方に戻すと、変えた内容は空になる
    expect(editCut(evs, editTile(evs, seat, ed, x.key!, x.pai), x.at, x.tsumogiri)).toEqual(NO_EDITS);
  });

  it('自分の河：打牌と、その牌を引いた元（配牌・ツモ）を一緒に変える。残りの手の牌は変わらない', () => {
    const before = boardAt(evs, seat, last, NO_EDITS);
    const mine = before.rivers[seat].filter((r) => r.key);
    expect(mine.length).toBeGreaterThan(3);
    for (const x of mine) {
      const to = tileChoices(evs, seat, last, NO_EDITS, x.key!).find((c) => !c.off && !c.cur)!.pai;
      const now = applyEdits(evs, seat, last, editTile(evs, seat, NO_EDITS, x.key!, to));
      expect(now[x.at].pai).toBe(to);
      expect(handAt(now, seat, last).map((h) => h.pai).sort()).toEqual(before.hand.map((h) => h.pai).sort());
    }
  });

  // 東2局：自分のチー2つと、ほかの家のポンがある
  const evs2 = (() => { const a = all.slice(all.findIndex((e) => e.type === 'end_kyoku') + 1); return a.slice(a.findIndex((e) => e.type === 'start_kyoku')); })();
  const last2 = (() => { let i = 0; while (decisionAt(evs2, seat, i + 1) >= 0) i++; return decisionAt(evs2, seat, i); })();
  const sorted = (xs: string[]) => [...xs].sort();

  it('鳴いた面子：選べるすべての形で、鳴かれた捨て牌も一緒に変わり、手の牌は変わらず、どの牌も4枚（赤五は1枚）まで', () => {
    let own = 0; let others = 0; let chis = 0;
    for (const [ev, to] of [[evs, last], [evs2, last2]] as const) {
      const before = boardAt(ev, seat, to, NO_EDITS);
      before.melds.forEach((ms, s) => ms.forEach((m) => {
        if (s === seat) own++; else others++;
        for (const c of meldChoices(ev, seat, to, NO_EDITS, m.at)) for (const shape of c.shapes) {
          const ed = editMeld(ev, to, NO_EDITS, m.at, shape);
          const now = applyEdits(ev, seat, to, ed);
          const b = boardAt(ev, seat, to, ed);
          if (shape.type === 'chi') chis++;
          expect(now[m.at]).toMatchObject({ type: shape.type, pai: shape.pai, consumed: shape.consumed });
          expect(b.rivers.flat().find((x) => x.meld === m.at)!.pai).toBe(shape.pai);
          expect(sorted(handAt(now, seat, to).map((h) => h.pai))).toEqual(sorted(before.hand.map((h) => h.pai)));
          for (const p of meldTiles(shape)) expect(seenCount(now, seat, to, p)).toBeLessThanOrEqual(p.endsWith('r') ? 1 : 4);
          // 変わるのは、鳴き・鳴かれた打牌と、自分の鳴きなら手から出した2枚の元（配牌・ツモ）だけ
          const diff = now.filter((e, i) => JSON.stringify(e) !== JSON.stringify(ev[i])).length;
          expect(diff).toBeLessThanOrEqual(s === seat ? 4 : 2);
        }
        // 元の面子も候補にあり、選び直すと変更なしに戻る
        const orig = meldAt(ev, to, NO_EDITS, m.at);
        expect(meldChoices(ev, seat, to, NO_EDITS, m.at).find((c) => c.pai === orig.pai)!.shapes).toContainEqual(orig);
        expect(editMeld(ev, to, { ...NO_EDITS, melds: { [m.at]: { ...orig, pai: 'x' } } }, m.at, orig)).toEqual(NO_EDITS);
      }));
    }
    expect([own > 0, others > 0, chis > 0]).toEqual([true, true, true]);
  });

  it('チーにできるのは、上家から鳴いたときだけ', () => {
    for (const ms of boardAt(evs2, seat, last2, NO_EDITS).melds) for (const m of ms) {
      const kamicha = ((evs2[m.at].actor as number) + 3) % 4 === evs2[m.at].target;
      expect(meldChoices(evs2, seat, last2, NO_EDITS, m.at).some((c) => c.shapes.some((x) => x.type === 'chi'))).toBe(kamicha);
    }
  });

  it('槓：加槓はポンと足した牌が一緒に、暗槓は4枚が変わる。自分の捨て牌が鳴かれた分は、その牌の元も変わる', () => {
    const me = ['1m', '1m', '1m', '2m', '3m', '4m', '6p', '7p', '8p', 'E', 'E', 'N', 'N'];
    const unknown = Array(13).fill('?') as string[];
    const ev: MjaiEvent[] = [
      { type: 'start_kyoku', bakaze: 'E', kyoku: 1, honba: 0, kyotaku: 0, oya: 0, dora_marker: '9s', scores: [25000, 25000, 25000, 25000], tehais: [me, unknown, unknown, unknown] },
      { type: 'tsumo', actor: 0, pai: '1m' }, { type: 'ankan', actor: 0, consumed: ['1m', '1m', '1m', '1m'] }, { type: 'dora', dora_marker: '8s' },
      { type: 'tsumo', actor: 0, pai: '9p' }, { type: 'dahai', actor: 0, pai: 'N', tsumogiri: false },
      { type: 'pon', actor: 2, target: 0, pai: 'N', consumed: ['N', 'N'] }, { type: 'dahai', actor: 2, pai: 'E', tsumogiri: false },
      { type: 'pon', actor: 0, target: 2, pai: 'E', consumed: ['E', 'E'] }, { type: 'dahai', actor: 0, pai: '9p', tsumogiri: false },
      { type: 'tsumo', actor: 1, pai: '?' }, { type: 'dahai', actor: 1, pai: '9m', tsumogiri: true }, { type: 'tsumo', actor: 2, pai: '?' }, { type: 'dahai', actor: 2, pai: '9m', tsumogiri: true },
      { type: 'tsumo', actor: 3, pai: '?' }, { type: 'dahai', actor: 3, pai: '9m', tsumogiri: true },
      { type: 'tsumo', actor: 0, pai: 'E' }, { type: 'kakan', actor: 0, pai: 'E', consumed: ['E', 'E', 'E'] }, { type: 'tsumo', actor: 0, pai: 'C' },
    ] as MjaiEvent[];
    const to = ev.length - 1;
    const hand = sorted(handAt(ev, 0, to).map((h) => h.pai));
    const put = (i: number, pai: string, pick: (m: MeldShape) => boolean = () => true) => editMeld(ev, to, NO_EDITS, i, meldChoices(ev, 0, to, NO_EDITS, i).find((c) => c.pai === pai)!.shapes.find(pick)!);
    // 加槓：赤五を足した牌にする
    const kakan = applyEdits(ev, 0, to, put(8, '5s', (m) => m.added === '5sr'));
    expect(kakan[7].pai).toBe('5s');
    expect(kakan[16].pai).toBe('5sr');
    expect(kakan[17]).toMatchObject({ pai: '5sr', consumed: ['5s', '5s', '5s'] });
    expect(sorted(handAt(kakan, 0, to).map((h) => h.pai))).toEqual(hand);
    expect(boardAt(ev, 0, to, put(8, 'P')).melds[0].map((m) => meldTiles(m.shape).length)).toEqual([4, 4]);
    // 暗槓：1枚でも見えている牌では槓できない
    const ankan = applyEdits(ev, 0, to, put(2, 'P'));
    expect(ankan[2].consumed).toEqual(['P', 'P', 'P', 'P']);
    expect((ankan[0].tehais as string[][])[0].filter((p) => p === 'P')).toHaveLength(3);
    expect(ankan[1].pai).toBe('P');
    expect(sorted(handAt(ankan, 0, to).map((h) => h.pai))).toEqual(hand);
    expect(meldChoices(ev, 0, to, NO_EDITS, 2).find((c) => c.pai === '9m')!.shapes).toEqual([]);
    // 自分が切って鳴かれた北 → 發
    const pon = applyEdits(ev, 0, to, put(6, 'F'));
    expect(pon[5].pai).toBe('F');
    expect((pon[0].tehais as string[][])[0].filter((p) => p === 'F')).toHaveLength(1);
    expect(sorted(handAt(pon, 0, to).map((h) => h.pai))).toEqual(hand);
  });

  it('ドラ表示牌を変える', () => {
    const now = applyEdits(evs, seat, last, editTile(evs, seat, NO_EDITS, 'o:0', 'N'));
    expect(now[0].dora_marker).toBe('N');
    expect(evs[0].dora_marker).not.toBe('N');
  });

  it('点数など：その局面の値で入れ、立直で出した1000点の分を戻して局の始めの値にする', () => {
    const r = (seat + 1) % 4;
    const after: MjaiEvent[] = [evs[0], { type: 'reach_accepted', actor: r }, ...evs.slice(1)];
    const st = evs[0] as MjaiEvent & { scores: number[]; kyotaku: number };
    const p = pointsAt(after, 1);
    expect(p.scores[r]).toBe(st.scores[r] - 1000);
    expect(p.kyotaku).toBe(st.kyotaku + 1);
    expect(minKyotaku(after, 1)).toBe(1);
    expect(editPoints(after, 1, NO_EDITS, p).points).toBeNull(); // 元と同じなら、変更なし
    const want = { scores: p.scores.map((v, i) => (i === r ? 5000 : v)), bakaze: 'S', honba: p.honba + 2, kyotaku: 3 };
    const ed = editPoints(after, 1, NO_EDITS, want);
    expect(countEdits(after, 1, ed)).toBe(4);
    const now = applyEdits(after, seat, 1, ed);
    expect((now[0].scores as number[])[r]).toBe(6000);
    expect(now[0]).toMatchObject({ bakaze: 'S', honba: want.honba, kyotaku: 2 });
    expect(pointsAt(now, 1)).toEqual(want);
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
