import { describe, expect, it } from 'vitest';
import { isIos, pxrWidth, runPool } from '../src/lib/pxrEngine';
import { cappedMemory } from '../src/lib/wasmMemory';

describe('pxr を動かす数とメモリ', () => {
  it('共有メモリの上限だけを下げ、ほかは変えない', () => {
    const asked: WebAssembly.MemoryDescriptor[] = [];
    class Spy extends WebAssembly.Memory { constructor(d: WebAssembly.MemoryDescriptor) { asked.push(d); super(d); } }
    const M = cappedMemory(Spy, 256);
    const m = new M({ initial: 256, maximum: 65536, shared: true });
    expect(m).toBeInstanceOf(WebAssembly.Memory);
    new M({ initial: 1, maximum: 2, shared: true });
    new M({ initial: 1 });
    expect(asked).toEqual([{ initial: 256, maximum: 4096, shared: true }, { initial: 1, maximum: 2, shared: true }, { initial: 1 }]);
    expect(() => m.grow(4096 - 256 + 1)).toThrow();
  });
  it('iPhone・iPad は同時に2つまで', () => {
    expect(isIos('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)', 5)).toBe(true);
    expect([isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5), isIos('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)]).toEqual([true, false]);
    expect([pxrWidth(13, 6, true), pxrWidth(13, 8, false), pxrWidth(1, 8, false), pxrWidth(13, 1, true)]).toEqual([2, 4, 1, 1]);
  });
  it('2つ目からが準備できなくても、動いた分で全部の仕事を終える。1つ目が駄目なら失敗にする', async () => {
    const jobs = [1, 2, 3, 4, 5]; const did: number[] = [];
    let n = 0;
    const boot = async () => { if (++n > 1) throw new Error('Out of memory'); return n; };
    expect(await runPool(4, boot, async () => { while (jobs.length) { did.push(jobs.shift()!); await null; } })).toBe(1);
    expect(did).toEqual([1, 2, 3, 4, 5]);
    await expect(runPool(2, async () => { throw new Error('Out of memory'); }, async () => {})).rejects.toThrow('Out of memory');
  });
});
