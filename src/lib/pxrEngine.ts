// pxr を端末の中で動かし、半荘の局ごとに解析を付ける（サーバーは使わない）。
// モデル（約24MB、CC BY-NC 4.0）は最初の1回だけ読み込み、端末に保存して次からはそれを使う
import { roundEvents } from './miaiFile';
import type { MjaiEvent } from './mikiri';
import { pxrSummary } from './pxr';
import type { PxrReply, PxrRequest } from './pxr.worker';

/** 置き場所は VITE_PXR_MODEL_URL で変えられる（ブラウザから読めるよう CORS が要る） */
export const PXR_MODEL = {
  url: (import.meta.env.VITE_PXR_MODEL_URL as string | undefined) || '/pxr/models/pxr-7m-v1.1-fp16.bin',
  sha256: 'e46b11cf07aaef88bba29e03ff8b339c52a276d6b22db0401461316ea1e0d54d',
  bytes: 24278584,
  cache: 'pxr-model',
};
export type PxrProgress = { stage: 'download' | 'start' | 'analyze'; done: number; total: number };
export type PxrRound = { id: string; kyoku: number; honba: number; json: unknown };

async function verified(b: ArrayBuffer) {
  const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
  return h === PXR_MODEL.sha256;
}

async function loadModel(onProgress: (p: PxrProgress) => void): Promise<ArrayBuffer> {
  // 端末の保存が使えない（プライベートブラウズなど）ときは、毎回読み込む
  const cache = await caches.open(PXR_MODEL.cache).catch(() => null);
  const key = `/pxr-model/${PXR_MODEL.sha256}`;
  const hit = await cache?.match(key);
  if (hit) { const b = await hit.arrayBuffer(); if (await verified(b)) return b; }
  const res = await fetch(PXR_MODEL.url);
  if (!res.ok || !res.body) throw new Error(`pxrのモデルを読み込めませんでした（${res.status}）`);
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let done = 0;
  for (const r = res.body.getReader(); ;) {
    const x = await r.read();
    if (x.done) break;
    parts.push(x.value); done += x.value.length;
    onProgress({ stage: 'download', done, total: PXR_MODEL.bytes });
  }
  const b = await new Blob(parts).arrayBuffer();
  if (!await verified(b)) throw new Error('pxrのモデルが正しく読み込めませんでした。もう一度お試しください');
  if (cache) {
    for (const k of await cache.keys()) await cache.delete(k);
    await cache.put(key, new Response(b)).catch(() => { /* 空きが無ければ保存しない */ });
  }
  return b;
}

const ask = (w: Worker, m: PxrRequest) => new Promise<Exclude<PxrReply, { error: string }>>((resolve, reject) => {
  w.onmessage = ({ data }: MessageEvent<PxrReply>) => ('error' in data ? reject(new Error(data.error)) : resolve(data));
  w.onerror = (e) => reject(new Error(e.message || 'pxrを動かせませんでした'));
  w.postMessage(m);
});

/** 同時に動かす数（端末のCPUの数から。メモリが足りなくならないよう4まで） */
export const pxrWidth = (rounds: number, cores = navigator.hardwareConcurrency || 4) => Math.max(1, Math.min(4, cores - 1, rounds));

/** 半荘を解析して、1局終わるたびに保存する。読めない局があっても、ほかの局は続ける */
export async function analyzePxr(rounds: PxrRound[], seat: number, names: string[], onProgress: (p: PxrProgress) => void) {
  const model = await loadModel(onProgress);
  onProgress({ stage: 'start', done: 0, total: rounds.length });
  const { attachSummaryToRounds } = await import('./naga');
  const workers: Worker[] = [];
  const failed: { round: PxrRound; error: string }[] = [];
  const startedAt = performance.now();
  let next = 0;
  let done = 0;
  const run = async () => {
    const w = new Worker(new URL('./pxr.worker.ts', import.meta.url), { type: 'module' });
    workers.push(w);
    await ask(w, { model });
    while (next < rounds.length) {
      const r = rounds[next++];
      try {
        const evs = roundEvents(r.json) as MjaiEvent[];
        const a = await ask(w, { events: evs, seat });
        if (!('outputs' in a)) throw new Error('結果がありません');
        const n = await attachSummaryToRounds('other', pxrSummary(evs, a.decisions, a.outputs, seat, names), '', [r], undefined, true);
        if (!n.attached) throw new Error('牌譜と合わず、付けられませんでした');
      } catch (e) { failed.push({ round: r, error: e instanceof Error ? e.message : String(e) }); }
      onProgress({ stage: 'analyze', done: ++done, total: rounds.length });
    }
  };
  try { await Promise.all(Array.from({ length: pxrWidth(rounds.length) }, run)); } finally { workers.forEach((w) => w.terminate()); }
  return { done: rounds.length - failed.length, failed, workers: workers.length, ms: performance.now() - startedAt };
}
