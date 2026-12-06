import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { CHANKAN_URL, KAN_URL, RINSHAN_URL, SAMPLE_URL } from './fixtures';
import { extractMiai, miaiTenhou, type MiaiResult } from '../src/lib/miai';
import { parseTenhou, type TenhouJson } from '../src/core/tenhou';
import { replayFrames } from '../src/core/replay';
import {
  addSeat, buildReports, emptyStats, isComplete, kind34, personResolver, playersOf, pointsOf, roundFacts, waitsOf,
  type StatInput,
} from '../src/lib/playerStats';

const jsonOf = (url: string) => JSON.parse(decodeURIComponent(url.split('#json=')[1].replace(/&ts=.*$/, ''))) as TenhouJson;
const counts = (tiles: number[]) => { const c = Array(34).fill(0); for (const t of tiles) c[kind34(t)]++; return c; };

describe('和了形と待ち', () => {
  it('面子手・七対子・国士を和了とみなす', () => {
    expect(isComplete(counts([11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 21, 21, 45, 45]))).toBe(true);
    expect(isComplete(counts([11, 11, 13, 13, 15, 15, 17, 17, 19, 19, 21, 21, 45, 45]))).toBe(true);
    expect(isComplete(counts([11, 19, 21, 29, 31, 39, 41, 42, 43, 44, 45, 46, 47, 47]))).toBe(true);
    expect(isComplete(counts([11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 21, 22, 45, 45]))).toBe(false);
  });
  it('両面の待ち・多面張・赤五', () => {
    expect(waitsOf(counts([11, 12, 13, 23, 24, 31, 32, 33, 41, 41, 41, 47, 47]))).toEqual([kind34(22), kind34(25)]);
    // 1112345678999 萬：九面張
    expect(waitsOf(counts([11, 11, 11, 12, 13, 14, 15, 16, 17, 18, 19, 19, 19]))).toHaveLength(9);
    expect(waitsOf(counts([11, 12, 13, 51, 16, 31, 32, 33, 41, 41, 41, 47, 47]))).toEqual([kind34(14), kind34(17)]);
  });
  it('和了の点数の文字列から素点を出す', () => {
    expect(pointsOf('30符2飜2900点', 4)).toBe(2900);
    expect(pointsOf('満貫2000-4000点', 4)).toBe(8000);
    expect(pointsOf('30符1飜300-500点', 4)).toBe(1100);
    expect(pointsOf('40符2飜1300点∀', 4)).toBe(3900);
    expect(pointsOf('満貫2000-4000点', 3)).toBe(6000);
    expect(pointsOf('役満32000点', 4)).toBe(32000);
  });
});

describe('1局の事実', () => {
  it('ロン和了：和了・放銃・立直（放銃者は立直中）', () => {
    const j = jsonOf(SAMPLE_URL);
    const f = roundFacts(j);
    expect(f.players).toBe(4);
    expect(f.kind).toBe('agari');
    expect(f.unknownHands).toEqual([]);
    const [, , c, d] = f.seats;
    expect(c.win).toMatchObject({ tsumo: false, points: 2900, status: 'furo' });
    expect(d.dealIn).toEqual({ points: 2900, status: 'riichi', to: ['furo'] });
    expect(d.riichi).toMatchObject({ chase: false, chased: false });
    expect(d.riichi!.left).not.toBeNull();
    // 打牌の数が再生と同じ
    const frames = replayFrames(parseTenhou(JSON.stringify(j)));
    for (const s of [0, 1, 2, 3]) expect(f.seats[s].discards).toBe(frames.filter((x) => !x.end && x.seat === s).length);
  });
  it('槓・嶺上開花・槍槓の局も最後まで追える', () => {
    for (const url of [KAN_URL, RINSHAN_URL, CHANKAN_URL]) {
      const j = jsonOf(url);
      const f = roundFacts(j);
      const frames = replayFrames(parseTenhou(JSON.stringify(j)));
      expect(f.unknownHands).toEqual([]);
      for (const s of [0, 1, 2, 3]) expect(f.seats[s].discards).toBe(frames.filter((x) => !x.end && x.seat === s).length);
      expect(f.seats.filter((x) => x.win)).toHaveLength(1);
    }
    const r = roundFacts(jsonOf(RINSHAN_URL)).seats[3];
    expect(r.win).toMatchObject({ tsumo: true, points: 8000, status: 'riichi' });
    expect(r.riichi).toBeTruthy();
  });
  it('点数の文字列が無いときは、収支から本場・供託を引いて打点を出す', () => {
    const j = jsonOf(SAMPLE_URL); // 南3局2本場、Dの立直棒あり、Cが2900点を和了（収支 +4500 = 2900 + 600 + 1000）
    const r = [...(j.log[0] as unknown[])];
    const res = r[16] as unknown[];
    r[16] = [res[0], res[1], [...(res[2] as unknown[]).slice(0, 3), '']];
    expect(roundFacts({ ...j, log: [r] }).seats[2].win!.points).toBe(2900);
  });
  it('流局：収支で聴牌を決める。収支が無ければ手牌から', () => {
    const j = jsonOf(SAMPLE_URL);
    const r = [...(j.log[0] as unknown[])];
    r[16] = ['流局', [1500, -1500, 1500, -1500]];
    const f = roundFacts({ ...j, log: [r] });
    expect(f.kind).toBe('draw');
    expect(f.seats.map((x) => x.tenpaiAtDraw)).toEqual([true, false, true, false]);
    r[16] = ['九種九牌'];
    expect(roundFacts({ ...j, log: [r] }).kind).toBe('abortive');
  });
  it('三人打ちを見分ける', () => {
    expect(playersOf({ title: [], name: ['a', 'b', 'c', ''], rule: { disp: '三般南', aka: 1 }, log: [] })).toBe(3);
    expect(playersOf(jsonOf(SAMPLE_URL))).toBe(4);
  });
});

// 実際のMiaiの解析結果（4人・半荘）。局ごとの牌譜にして集計する
const res: MiaiResult = JSON.parse(gunzipSync(readFileSync(new URL('./miai-review.json.gz', import.meta.url))).toString());
const game = miaiTenhou(res.review);
const perRound = game.log.map((round) => ({ ...game, log: [round] }));

describe('半荘の集計', () => {
  it('どの局も手牌が記録と合い、打牌の数が再生と同じ', () => {
    for (const j of perRound) {
      const f = roundFacts(j);
      expect(f.unknownHands).toEqual([]);
      const frames = replayFrames(parseTenhou(JSON.stringify(j)));
      for (const s of [0, 1, 2, 3]) expect(f.seats[s].discards).toBe(frames.filter((x) => !x.end && x.seat === s).length);
    }
  });
  it('人ごとに合計し、和了・放銃の数が結果と合う', () => {
    const inputs: StatInput[] = perRound.map((json, i) => ({ roundId: `r${i}`, gameId: 'g', json, unknownHands: [], ai: [] }));
    const reps = buildReports(inputs, (x) => x, false);
    expect(reps.size).toBe(4);
    let wins = 0;
    for (const rep of reps.values()) {
      const st = rep.byPlayers[4].stats;
      expect(st.rounds).toBe(perRound.length);
      expect(st.games).toBe(1);
      wins += st.win.n;
    }
    const agari = perRound.reduce((a, j) => a + ((j.log[0] as unknown[])[16] as unknown[]).filter((x, i) => i % 2 === 1 && Array.isArray(x) && (j.log[0] as unknown[][])[16][0] === '和了').length, 0);
    expect(wins).toBe(agari);
    // 解析済みの局だけにすると、解析の無い局は数えない
    expect(buildReports(inputs, (x) => x, true).size).toBe(0);
  });
  it('名寄せ：別名を1人にまとめる', () => {
    const names = game.name;
    const resolve = personResolver([{ id: 'p', name: 'まとめ' }], [{ alias: names[0], player_id: 'p' }, { alias: names[1], player_id: 'p' }]);
    const inputs: StatInput[] = perRound.map((json, i) => ({ roundId: `r${i}`, gameId: 'g', json, unknownHands: [], ai: [] }));
    const reps = buildReports(inputs, resolve, false);
    expect(reps.size).toBe(3);
    const p = reps.get('まとめ')!;
    expect(p.names.sort()).toEqual([names[0], names[1]].sort());
    expect(p.byPlayers[4].stats.rounds).toBe(perRound.length * 2);
    expect(resolve('まとめ')).toBe('まとめ');
    expect(resolve('知らない人')).toBe('知らない人');
  });
  it('AIごとの一致率・悪手率・判定数（解析した家だけ）', () => {
    const sum = extractMiai(res);
    const me = res.review.seat;
    const inputs: StatInput[] = perRound.map((json, i) => {
      const r = json.log[0] as [number[]];
      const k = sum.kyokus.find((x) => x.kyoku === r[0][0] && x.honba === r[0][1]);
      return { roundId: `r${i}`, gameId: 'g', json, unknownHands: [], ai: k ? [{ reportId: sum.reportId, types: sum.types, kyoku: k }] : [] };
    });
    const reps = buildReports(inputs, (x) => x, true);
    const rep = reps.get(game.name[me])!;
    const p = rep.byPlayers[4];
    expect(p.ai.map((x) => x.type)).toEqual(sum.types);
    const row = p.ai[0];
    expect(row.n).toBeGreaterThan(0);
    expect(row.match).toBeLessThanOrEqual(row.n);
    expect(row.judged).toBeGreaterThan(0);
    expect(row.judged).toBeLessThanOrEqual(p.discards);
    // 同じAIを2回取り込んでも二重に数えない
    const twice = inputs.map((x) => ({ ...x, ai: [...x.ai, ...x.ai] }));
    expect(buildReports(twice, (x) => x, true).get(game.name[me])!.byPlayers[4].ai[0]).toEqual(row);
  });
  it('合計に足す', () => {
    const st = emptyStats();
    addSeat(st, { seat: 0, name: 'a', discards: 10, called: true, win: { tsumo: true, points: 1000, turn: 11, status: 'furo' } }, 'agari');
    expect(st.win).toEqual({ n: 1, d: 1 });
    expect(st.furo).toEqual({ n: 1, d: 1 });
    expect(st.winTurn).toEqual({ sum: 11, n: 1 });
  });
});
