import { describe, expect, it } from 'vitest';
import { createSaver, type SaverState } from '../src/lib/roundSaver';

/** 書き込みを手で終わらせられる保存 */
function setup() {
  const states: SaverState[] = [];
  const writes: { value: string; ok: () => void; ng: () => void }[] = [];
  const doc = { value: '' };
  const saver = createSaver(() => new Promise<string>((res, rej) => {
    const value = doc.value;
    writes.push({ value, ok: () => res(value), ng: () => rej(new Error('通信エラー')) });
  }), (s) => states.push(s));
  const edit = (v: string) => { doc.value = v; saver.touch(); };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  return { saver, states, writes, edit, tick };
}

describe('局の保存', () => {
  it('保存できたら、保存済みになる', async () => {
    const { saver, states, writes, edit, tick } = setup();
    edit('a');
    expect(saver.dirty()).toBe(true);
    const p = saver.save(false); await tick(); writes[0].ok(); await p;
    expect(saver.dirty()).toBe(false);
    expect(states).toEqual(['dirty', 'saving', 'saved']);
  });
  it('保存中に変えた分は、保存済みにしない', async () => {
    const { saver, states, writes, edit, tick } = setup();
    edit('a');
    const p = saver.save(false); await tick();
    edit('b'); writes[0].ok(); await p;
    expect(saver.dirty()).toBe(true);
    expect(states.at(-1)).toBe('dirty');
    const q = saver.save(false); await tick(); writes[1].ok(); await q;
    expect(writes[1].value).toBe('b');
    expect(saver.dirty()).toBe(false);
  });
  it('書き込みは1つずつで、後の保存は最新の中身を書く', async () => {
    const { saver, writes, edit, tick } = setup();
    edit('a');
    const p = saver.save(false); await tick();
    edit('b');
    const q = saver.save(true); await tick();
    expect(writes).toHaveLength(1);
    edit('c'); writes[0].ok(); await p; await tick(); writes[1].ok(); await q;
    expect(writes.map((w) => w.value)).toEqual(['a', 'c']);
    expect(saver.dirty()).toBe(false);
  });
  it('失敗したら保存していない扱いのままで、もう一度保存できる', async () => {
    const { saver, states, writes, edit, tick } = setup();
    edit('a');
    const p = saver.save(false); await tick(); writes[0].ng();
    await expect(p).rejects.toThrow('通信エラー');
    expect(saver.dirty()).toBe(true);
    expect(states.at(-1)).toBe('error');
    const q = saver.save(false); await tick(); writes[1].ok(); await q;
    expect(saver.dirty()).toBe(false);
  });
});
