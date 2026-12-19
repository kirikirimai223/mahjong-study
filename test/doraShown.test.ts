import { describe, expect, it } from 'vitest';
import { parseTenhou } from '../src/core/tenhou';
import { replayFrames } from '../src/core/replay';
import { shownDoraCount } from '../src/lib/doraShown';
import { KAN_URL, SAMPLE_URL } from './fixtures';

describe('振り返りの卓に出すドラ表示牌', () => {
  it('槓のない局では最初の1枚だけ', () => {
    const log = parseTenhou(SAMPLE_URL);
    const frames = replayFrames(log);
    const total = log.setup.doraIndicators.length;
    frames.forEach((_, i) => expect(shownDoraCount(frames, i, total)).toBe(1));
  });

  it('局の途中では、まだ槓していない分の新ドラはめくれていない', () => {
    const log = parseTenhou(KAN_URL);
    const frames = replayFrames(log);
    const total = log.setup.doraIndicators.length;
    expect(total).toBe(5);
    const firstKan = frames.findIndex((f) => f.seats.some((s) => s.melds.some((m) => m.kind.endsWith('kan'))));
    expect(firstKan).toBeGreaterThan(0);
    for (let i = 0; i < firstKan; i++) expect(shownDoraCount(frames, i, total)).toBe(1);
    // 4回続けて槓した直後の打牌：最後の加槓の分はまだめくれていない。切った後なら全部
    expect(shownDoraCount(frames, firstKan, total)).toBe(4);
    expect(shownDoraCount(frames, firstKan, total, true)).toBe(5);
    // 次の家の手番ではめくれている
    expect(shownDoraCount(frames, firstKan + 1, total)).toBe(5);
    // 局の終わりは牌譜のとおりすべて
    expect(shownDoraCount(frames, frames.length - 1, total)).toBe(5);
  });
});
