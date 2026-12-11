import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CHAT_PROMPT, parsePastedRead } from '../src/lib/photoPrompt';
import { draftFromRead } from '../src/lib/photoBoard';

const READ = readFileSync(new URL('../e2e/photo-read.json', import.meta.url), 'utf8');

describe('Claude のアプリで読み取った結果を貼る', () => {
  it('指示の中の「返す形」の例は、そのまま読み込める', () => {
    const r = parsePastedRead(CHAT_PROMPT);
    expect(r.seats.bottom.melds[0]).toEqual({ kind: 'pon', tiles: ['5p', '5p', '5p'], sideways: 0 });
    expect(r.doraIndicators).toEqual(['8p']);
  });
  it('説明の文やコードブロックが混ざった返事から、JSONだけを取り出す', () => {
    const r = parsePastedRead(`読み取りました。\n\n\`\`\`json\n${READ}\n\`\`\`\n\n自信のない所は notes に書きました。`);
    expect(r).toEqual(JSON.parse(READ));
    // コードブロックが無くても読める
    expect(parsePastedRead(`はい：${READ} 以上です`)).toEqual(JSON.parse(READ));
  });
  it('読めない牌は除いて、メモに残す。河が牌の文字だけでも読める', () => {
    const r = parsePastedRead(JSON.stringify({ seats: { bottom: { river: ['1z', '9z', { tile: '5m', sideways: true }], hand: ['1m', 'xx'], melds: [] } }, doraIndicators: ['8p'] }));
    expect(r.seats.bottom.river).toEqual([{ tile: '1z', sideways: false }, { tile: '5m', sideways: true }]);
    expect(r.seats.bottom.hand).toEqual(['1m']);
    expect(r.seats.bottom.handVisible).toBe(true);
    expect(r.seats.top).toEqual({ river: [], hand: [], handVisible: false, melds: [] });
    expect(r.notes).toMatch(/9z/);
    expect(() => draftFromRead(r, 0)).not.toThrow();
  });
  it('JSONが無い・崩れているときは分かるように断る', () => {
    expect(() => parsePastedRead('')).toThrow(/貼ってください/);
    expect(() => parsePastedRead('写真が見えません')).toThrow(/見つかりません/);
    expect(() => parsePastedRead('```json\n{ "seats": { "bottom": [ }\n```')).toThrow(/崩れています/);
    expect(() => parsePastedRead('{"a": 1}')).toThrow(/席/);
  });
});
