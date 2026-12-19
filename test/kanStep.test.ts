import { describe, expect, it } from 'vitest';
import { parseTenhou } from '../src/core/tenhou';
import { replayFrames } from '../src/core/replay';
import { findFrame, frameKey, withKanSteps } from '../src/lib/kanStep';
import { shownDoraCount } from '../src/lib/doraShown';

// 東家がポンした中を、17巡目にツモってきた中で加槓し、嶺上牌の4索をツモ切りした局（実際の対局。名前は伏せた）
const JSON_E1 = '{"log":[[[0,0,0],[25000,25000,25000,25000],[14,42],[],[15,23,23,25,52,26,32,35,53,38,46,47,47],[13,14,12,34,"p474747",43,23,21,42,29,41,42,11,22,41,17,47,34,33],[38,32,46,35,12,60,26,60,60,60,60,60,60,60,60,60,"k47474747",60],[11,12,16,18,18,21,22,24,24,29,38,39,44],[17,34,22,29,45,17,38,31,46,13,36,29,35,37,44,27,32],[29,21,44,60,60,34,12,60,11,39,46,38,38,24,60,60,60],[11,12,13,19,19,21,25,26,31,31,32,39,43],[35,14,17,51,45,33,23,28,32,46,27,43,24,27,42,41,26],[43,39,21,35,60,17,60,60,32,31,"r46",60,60,60,60,60,60],[13,14,15,16,19,21,28,33,34,37,44,44,47],[18,39,36,26,45,27,28,15,25,41,19,46,24,22,16,37,38],[21,28,39,47,60,19,44,44,28,60,37,60,60,60,27,60,34],["和了",[13000,-4000,-4000,-4000],[0,0,0,"満貫4000点∀","役牌 中(1飜)","ドラ(1飜)","赤ドラ(2飜)"]]]],"name":["A","B","C","D"],"rule":{"disp":"特南喰赤","aka51":1,"aka52":1,"aka53":1},"title":["",""]}';
const C = 47; // 中
const frames = replayFrames(parseTenhou(JSON_E1));

describe('槓をする直前の局面', () => {
  it('加槓のあとの打牌に、加槓する直前（中をツモって手に持ったところ）の局面が付く', () => {
    const f = frames.find((x) => x.beforeKan)!;
    expect(f.seat).toBe(0);
    expect(f.beforeKan!.kind).toBe('kakan');
    const before = f.beforeKan!.seats[0];
    expect(before.drawn).toBe(C);
    expect(before.melds.map((m) => m.kind)).toEqual(['pon']);
    // 槓のあとの打牌の局面では、加槓が済んで嶺上牌をツモっている
    expect(f.seats[0].melds.map((m) => m.kind)).toEqual(['kakan']);
    expect(f.seats[0].drawn).not.toBe(C);
    expect(frames.filter((x) => x.beforeKan)).toHaveLength(1);
  });

  it('槓の直前の1コマを、その打牌の前に入れる。URL の書き方で行き来できる', () => {
    const all = withKanSteps(frames);
    expect(all).toHaveLength(frames.length + 1);
    const i = all.findIndex((x) => x.kanStep);
    expect(all[i].kanStep).toBe('kakan');
    expect(all[i + 1].kanStep).toBeUndefined();
    expect(all[i].discardIndex).toBe(all[i + 1].discardIndex);
    expect(frameKey(all[i])).toBe(`0-${all[i].discardIndex}k`);
    expect(findFrame(all, frameKey(all[i]))).toBe(i);
    expect(findFrame(all, frameKey(all[i + 1]))).toBe(i + 1);
    expect(findFrame(all, 'x')).toBe(-1);
  });

  it('槓の直前は新ドラがまだめくれておらず、槓のあとの打牌でもまだ（打牌の後にめくれる）', () => {
    const all = withKanSteps(frames);
    const i = all.findIndex((x) => x.kanStep);
    expect(shownDoraCount(all, i, 2)).toBe(1);
    expect(shownDoraCount(all, i + 1, 2)).toBe(1);
    expect(shownDoraCount(all, i + 2, 2)).toBe(2);
  });
});
