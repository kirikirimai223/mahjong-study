import { describe, expect, it } from 'vitest';
import { parseTenhou } from '../src/core/tenhou';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { gokujanTenhou } from '../src/lib/gokujan';
import { miaiTenhou } from '../src/lib/miai';
import { photoOf, strip } from './photoFixture';
import { logToBoard, reconstruct, seededRandom } from '../src/core/board';
import { diagnose } from '../src/core/diagnose';
import { kindOf, type BoardSnapshot, type Seat } from '../src/core/types';
import {
  codeOf, draftFromRead, editorAsIs, editorFromDraft, fromOfSideways, PhotoError, removeMeld, rotateDraft, seatOfPos, solveCalls, tileOf,
  type DraftMeld, type PhotoRead,
} from '../src/lib/photoBoard';
import type { EditorData } from '../src/editor/main';
import { SAMPLE_URL, KAN_URL, RINSHAN_URL } from './fixtures';

const CASES = [['チー・立直・ロン', SAMPLE_URL], ['ポン・明槓・暗槓・加槓', KAN_URL], ['暗槓→嶺上開花', RINSHAN_URL]] as const;

describe.each(CASES)('写真から組み直す：%s', (_n, url) => {
  const log = parseTenhou(url);
  const board = logToBoard(log);
  const dealer = (board.setup.kyoku % 4) as Seat;

  it('鳴かれた牌を元の河の位置に戻し、副露も元と同じになる', () => {
    const got = solveCalls(photoOf(board), dealer);
    expect(strip(got.rivers.map((river) => ({ river })))).toEqual(strip(board.seats));
    // 同じ手番に続けた槓の順は写真からは分からないので、副露は中身だけ比べる
    const key = (ms: unknown[]) => ms.map((m) => JSON.stringify(m)).sort();
    got.melds.forEach((ms, s) => expect(key(ms)).toEqual(key(board.seats[s].melds)));
  });
  it('ロン牌が和了者の手牌に写っていても、放銃者の河の最後に戻す', () => {
    const got = solveCalls(photoOf(board, true), dealer);
    expect(strip(got.rivers.map((river) => ({ river })))).toEqual(strip(board.seats));
  });
  it('局データにすると、天鳳形式に組める', () => {
    const base: EditorData = { me: 0, names: [...log.meta.names], rule: log.meta.rule, setup: { ...board.setup }, seats: [], result: { kind: 'none' } };
    const { data, randomHands } = editorFromDraft(photoOf(board), base, seededRandom(1));
    expect(randomHands).toEqual([]);
    const r = data.result as { kind: string; winner: number; from: number; winTile: number | null };
    const b2: BoardSnapshot = {
      meta: { title: ['', ''], names: log.meta.names, rule: log.meta.rule }, setup: { ...board.setup, ...data.setup } as BoardSnapshot['setup'],
      seats: data.seats as BoardSnapshot['seats'],
      result: r.kind === 'agari' ? { raw: [], kind: 'agari', winner: r.winner as Seat, from: r.from as Seat } : { raw: [], kind: 'ryukyoku' },
      winTile: r.kind === 'agari' && r.winner === r.from ? r.winTile ?? undefined : undefined,
    };
    const rebuilt = reconstruct(b2, { random: seededRandom(7) });
    expect(rebuilt.seats.map((s) => s.discard.length)).toEqual(log.seats.map((s) => s.discard.length));
  });
});

describe('写真の読み取り結果を下書きにする', () => {
  it('牌の文字と天鳳のコード', () => {
    expect(['1m', '0m', '9p', '0s', '1z', '7z'].map(tileOf)).toEqual([11, 51, 29, 53, 41, 47]);
    expect([11, 51, 29, 53, 41, 47].map(codeOf)).toEqual(['1m', '0m', '9p', '0s', '1z', '7z']);
    expect(tileOf('8z')).toBeNull();
  });
  it('写真の位置と席：右が下家、奥が対面、左が上家', () => {
    expect((['bottom', 'right', 'top', 'left'] as const).map((p) => seatOfPos(2, p))).toEqual([2, 3, 0, 1]);
  });
  it('横向きの牌で鳴いた相手が決まる', () => {
    expect([0, 1, 2].map((i) => fromOfSideways(0, i, 3))).toEqual([3, 2, 1]);
    expect([0, 1, 2, 3].map((i) => fromOfSideways(1, i, 4))).toEqual([0, 3, 3, 2]);
  });
  it('添付の写真のような終局図（奥の家がチー・左の家が3副露）を下書きにする', () => {
    const read: PhotoRead = {
      seats: {
        bottom: { river: [{ tile: '6z', sideways: false }, { tile: '1s', sideways: false }], hand: ['1m', '1m', '4m', '5m', '2p', '3p', '4p', '9p', '9p', '7s', '7s', '7s', '3z'], handVisible: true, melds: [] },
        right: { river: [{ tile: '7z', sideways: false }, { tile: '8m', sideways: true }], hand: [], handVisible: false, melds: [{ kind: 'pon', tiles: ['5p', '0p', '5p'], sideways: 2 }] },
        top: { river: [{ tile: '1z', sideways: false }], hand: [], handVisible: false, melds: [{ kind: 'chi', tiles: ['2m', '3m', '4m'], sideways: 0 }] },
        left: { river: [], hand: [], handVisible: false, melds: [{ kind: 'ankan', tiles: ['6p', '6p', '6p', '6p'], sideways: -1 }] },
      },
      doraIndicators: ['8p'], uraIndicators: [], notes: '',
    };
    const d = draftFromRead(read, 0);
    expect(d.seats[1].river.map((x) => x.riichi)).toEqual([false, true]);
    expect(d.seats[1].melds[0]).toMatchObject({ kind: 'pon', called: 25, from: 2 }); // 右（席1）の下家＝奥（席2）
    expect(d.seats[2].melds[0]).toMatchObject({ kind: 'chi', called: 12, from: 1 }); // 奥（席2）の上家＝右（席1）
    expect(d.seats[3].melds[0]).toMatchObject({ kind: 'ankan', after: null });
    expect(d.dora).toEqual([28]);
  });
});

describe('入力が足りない・合わないとき', () => {
  const board = logToBoard(parseTenhou(SAMPLE_URL));
  it('鳴いたあとに切った牌が未入力なら知らせる', () => {
    const d = photoOf(board);
    const s = d.seats.findIndex((x) => x.melds.length);
    d.seats[s].melds[0].after = null;
    expect(() => solveCalls(d, 2)).toThrow(/最初に切った牌を選んでください/);
  });
  it('手番の順に並べられなければ知らせる（ロンなのに放銃者が最後に切っていない）', () => {
    const d = photoOf(board);
    if (d.result.kind !== 'ron') throw new Error('ロンの局のはず');
    d.result = { ...d.result, from: ((d.result.from + 2) % 4) as Seat };
    if (d.result.from === d.result.winner) d.result.from = ((d.result.from + 1) % 4) as Seat;
    expect(() => solveCalls(d, 2)).toThrow(PhotoError);
  });
  it('河の牌が1枚多いと並べられない', () => {
    const d = photoOf(board);
    d.seats[0].river.unshift({ tile: 41, riichi: false }, { tile: 41, riichi: false });
    expect(() => solveCalls(d, 2)).toThrow(/手番の順に並べられませんでした/);
  });
  it('写っていない手牌は、見えていない牌からランダムに補う', () => {
    const d = photoOf(board);
    d.seats[0].handVisible = false; d.seats[0].hand = [];
    const base: EditorData = { me: 0, names: ['a', 'b', 'c', 'd'], rule: { disp: '般南喰赤', aka: 1 }, setup: { ...board.setup }, seats: [], result: { kind: 'none' } };
    const { data, randomHands } = editorFromDraft(d, base, seededRandom(3));
    expect(randomHands).toEqual([0]);
    const hand = (data.seats[0] as { hand: number[] }).hand;
    expect(hand.length).toBe(13 - 3 * board.seats[0].melds.length);
    // 5枚目の牌は作らない
    const all = [...hand, ...board.seats.flatMap((b) => b.river.map((x) => x.tile))];
    for (const t of hand) expect(all.filter((x) => kindOf(x) === kindOf(t)).length).toBeLessThanOrEqual(4);
  });
});

describe('解析済みの実際の半荘（極雀・Miai の牌譜）', () => {
  const read = (f: string) => JSON.parse(gunzipSync(readFileSync(new URL(f, import.meta.url))).toString());
  const jsons = [gokujanTenhou(read('./gokujan-review.json.gz').data), miaiTenhou(read('./miai-review.json.gz').review)] as { log: unknown[] }[];
  const boards = jsons.flatMap((j) => j.log.map((lg) => logToBoard(parseTenhou(JSON.stringify({ ...j, log: [lg] })))));
  it('すべての局で、鳴かれた牌を元の河の位置に戻せる', () => {
    expect(boards.length).toBeGreaterThan(10);
    for (const b of boards) {
      const got = solveCalls(photoOf(b), (b.setup.kyoku % 4) as Seat);
      expect(strip(got.rivers.map((river) => ({ river })))).toEqual(strip(b.seats));
    }
  });
});

describe('下書きの編集', () => {
  const board = logToBoard(parseTenhou(KAN_URL));
  it('手前の家を変えても（席を回して戻せば）元と同じ', () => {
    const d = photoOf(board);
    expect(rotateDraft(rotateDraft(d, 1), -1)).toEqual(d);
    const r = rotateDraft(d, 2);
    expect(r.seats[2]).toMatchObject({ river: d.seats[0].river });
  });
  it('副露を消すと、それを指していた「鳴かれた牌」は未入力に戻り、後ろの副露の番号は詰める', () => {
    const d = photoOf(board);
    const m = (after: DraftMeld['after']): DraftMeld => ({ kind: 'pon', tiles: [41, 41, 41], called: 41, from: 1, after });
    d.seats[0].melds = [m({ seat: 2, meld: 0 }), m({ seat: 2, meld: 2 })];
    d.seats[2].melds = [m(0), m(1), m(2)];
    removeMeld(d, 2, 0);
    expect(d.seats[0].melds.map((x) => x.after)).toEqual([null, { seat: 2, meld: 1 }]);
  });
});

describe('写真のとおりに入れる（鳴いた時期はあとでエディタで直す）', () => {
  const log = parseTenhou(SAMPLE_URL);
  const board = logToBoard(log);
  const base: EditorData = { me: 0, names: [...log.meta.names], rule: log.meta.rule, setup: { ...board.setup }, seats: [], result: { kind: 'none' } };
  it('鳴いた時期が未入力でも、河・手牌・副露・ドラを写真のとおりに入れ、鳴かれた牌は仮に相手の河の最後に置く', () => {
    const d = photoOf(board);
    d.seats.forEach((s) => s.melds.forEach((m) => { m.after = null; }));
    const { data, randomHands, pending } = editorAsIs(d, base, seededRandom(1));
    expect(randomHands).toEqual([]);
    const seats = data.seats as { river: { tile: number; calledBy?: number }[]; melds: unknown[]; hand: number[] }[];
    seats.forEach((s, k) => {
      const visible = s.river.filter((x) => x.calledBy === undefined).map((x) => x.tile);
      if (d.result.kind === 'ron' && d.result.from === k) expect(s.river.at(-1)!.calledBy).toBeUndefined();
      expect(visible).toEqual(d.seats[k].river.map((x) => x.tile));
      expect(s.melds.length).toBe(d.seats[k].melds.length);
      for (const m of s.melds as { kind: string; from: number; riverIndex: number; called: number }[]) {
        if (m.kind === 'ankan' || m.kind === 'kakan') continue;
        expect(seats[m.from].river[m.riverIndex]).toEqual({ tile: m.called, calledBy: k });
      }
    });
    expect(data.setup.doraIndicators).toEqual(d.dora);
    const calls = d.seats.flatMap((s, k) => s.melds.map(() => k));
    expect(pending.map((p) => p.seat)).toEqual(calls);
    expect(pending[0].text).toMatch(/仮に/);
  });
  it('槓も仮に入る（加槓は元のポンと加槓）', () => {
    const b = logToBoard(parseTenhou(KAN_URL));
    const d = photoOf(b);
    const { data } = editorAsIs(d, { ...base, setup: { ...b.setup } }, seededRandom(1));
    const kinds = (data.seats as { melds: { kind: string }[] }[]).map((s) => s.melds.map((m) => m.kind).sort());
    const want = b.seats.map((s) => s.melds.map((m) => m.kind).sort());
    expect(kinds).toEqual(want);
  });
  it('和了牌が未入力でも止まらない。伏せた手牌は副露の分だけ少なく補う', () => {
    const d = photoOf(board);
    if (d.result.kind === 'ryukyoku') throw new Error('和了の局のはず');
    d.result.winTile = null;
    const s = d.seats.findIndex((x) => x.melds.length);
    d.seats[s].handVisible = false; d.seats[s].hand = [];
    const { data, randomHands } = editorAsIs(d, base, seededRandom(2));
    expect(randomHands).toEqual([s]);
    expect((data.seats[s] as { hand: number[] }).hand.length).toBe(13 - 3 * d.seats[s].melds.length);
    // ランダムで補った手牌には印を付ける（開始時の手牌を入れたら、エディタはこの手牌を使わない）
    expect((data.seats[s] as { handGuessed?: boolean }).handGuessed).toBe(true);
    expect(data.seats.filter((x) => (x as { handGuessed?: boolean }).handGuessed).length).toBe(1);
  });
  it('あとで開始時の手牌を入れると、ツモは写真の手牌との差で決まる。合わない配牌は、その牌を名指しで知らせる', () => {
    const d = photoOf(board);
    const { data } = editorAsIs(d, base, seededRandom(1));
    const r = data.result as { kind: string; winner: number; from: number; winTile: number | null };
    const snap = (haipai0: number[]): BoardSnapshot => ({
      meta: { title: ['', ''], names: log.meta.names, rule: log.meta.rule }, setup: { ...board.setup, ...data.setup } as BoardSnapshot['setup'],
      seats: (data.seats as BoardSnapshot['seats']).map((x, k) => (k === 0 ? { ...x, haipai: haipai0 } : x)),
      result: r.kind === 'agari' ? { raw: [], kind: 'agari', winner: r.winner as Seat, from: r.from as Seat } : { raw: [], kind: 'ryukyoku' },
      winTile: r.kind === 'agari' && r.winner === r.from ? r.winTile ?? undefined : undefined,
    });
    const haipai = [...log.seats[0].haipai];
    expect(diagnose(snap(haipai), log.meta.names).filter((i) => i.level !== 'warn')).toEqual([]);
    expect(reconstruct(snap(haipai), { random: seededRandom(5) }).seats[0].haipai).toEqual([...haipai].sort((a, z) => kindOf(a) - kindOf(z) || a - z));
    const bad = [...haipai];
    bad[0] = bad[0] === 47 ? 46 : 47;
    const issues = diagnose(snap(bad), log.meta.names).filter((i) => i.level !== 'warn');
    expect(issues.some((i) => i.seat === 0 && /開始時の手牌の.+が、河にも副露にも終局の手牌にもない/.test(i.message))).toBe(true);
  });
});
