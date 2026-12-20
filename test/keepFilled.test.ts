import { describe, expect, it } from 'vitest';
import { parseTenhou, toTenhouJson } from '../src/core/tenhou';
import { keepFilled, knownTiles, logToBoard, reconstruct, seededRandom } from '../src/core/board';
import { kindOf, type BoardSnapshot } from '../src/core/types';
import { SAMPLE_URL, KAN_URL, RINSHAN_URL, CHANKAN_URL } from './fixtures';

const CASES = [['南三局', SAMPLE_URL], ['四槓子', KAN_URL], ['嶺上開花', RINSHAN_URL], ['槍槓', CHANKAN_URL]] as const;
const full = (url: string) => logToBoard(parseTenhou(url), { haipai: true, draws: true });
const noDraws = (b: BoardSnapshot) => {
  b.seats.forEach((x) => { x.river.forEach((r) => { delete r.draw; }); x.melds.forEach((m) => { if ('draw' in m) delete m.draw; }); });
  return b;
};
const logOf = (b: BoardSnapshot, seed: number) => reconstruct(b, { random: seededRandom(seed) });
const tiles = (b: BoardSnapshot, seed: number) => JSON.stringify((toTenhouJson(logOf(b, seed)) as { log: unknown[][] }).log[0].slice(4, 16));

describe.each(CASES)('%s：補った牌の引き継ぎ', (_n, url) => {
  it.each([
    ['開始時の手牌だけ入力', (b: BoardSnapshot) => { noDraws(b).seats.forEach((x) => { x.hand = []; }); }],
    ['終局の手牌だけ入力（写真）', (b: BoardSnapshot) => { noDraws(b).seats.forEach((x) => { delete x.haipai; }); }],
  ])('%s：何度組んでも、前に補った牌のまま', (_k, cut) => {
    const b = full(url); cut(b);
    const before = structuredClone(b);
    const prev = logOf(b, 1);
    const want = JSON.stringify((toTenhouJson(prev) as { log: unknown[][] }).log[0].slice(4, 16));
    for (let seed = 2; seed <= 8; seed++) expect(tiles(keepFilled(b, prev), seed)).toBe(want);
    expect(b).toEqual(before); // 入力そのものは変えない
  });
});

describe('補った牌の引き継ぎ：直したとき', () => {
  const start = () => { const b = noDraws(full(SAMPLE_URL)); b.seats.forEach((x) => { x.hand = []; }); return b; };
  it('名前・点数・供託を直しても牌は同じで、直した値は入る', () => {
    const b = start();
    const prev = logOf(b, 1);
    const b2 = { ...b, meta: { ...b.meta, names: ['あ', 'い', 'う', 'え'] as typeof b.meta.names }, setup: { ...b.setup, kyotaku: 3 } };
    const next = logOf(keepFilled(b2, prev), 9);
    expect(next.seats).toEqual(prev.seats);
    expect(next.meta.names[0]).toBe('あ');
    expect(next.setup.kyotaku).toBe(3);
  });
  it('ある家の河を直すと、その家だけ補い直し、ほかの家は変わらない', () => {
    const b = start();
    const prev = logOf(b, 1);
    const b2 = structuredClone(b);
    const last = b2.seats[0].river.at(-1)!;
    last.tsumogiri = !last.tsumogiri;
    const kept = keepFilled(b2, prev);
    expect(kept.seats[0]).toEqual(b2.seats[0]);
    for (const s of [1, 2, 3]) expect(kept.seats[s].river.some((r) => r.draw !== undefined)).toBe(true);
  });
  it('ドラを足して5枚目になる牌は引き継がない', () => {
    const b = start();
    const prev = logOf(b, 1);
    const filled = keepFilled(b, prev);
    const count = (x: BoardSnapshot, k: number) => knownTiles(x).filter((t) => kindOf(t) === k).length;
    const k = [...Array(47).keys()].map((i) => i + 1).find((x) => x % 10 && count(filled, x) === 4 && count(b, x) < 4)!;
    expect(k).toBeDefined();
    const b2 = { ...b, setup: { ...b.setup, doraIndicators: [...b.setup.doraIndicators, k] } };
    const kept = keepFilled(b2, prev);
    expect(count(kept, k)).toBeLessThanOrEqual(4);
    expect(() => logOf(kept, 3)).not.toThrow();
  });
  it('別の対局の牌譜からは引き継がない', () => {
    const b = start();
    expect(keepFilled(b, parseTenhou(KAN_URL)).seats).toEqual(b.seats);
  });
});
