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

/** iPhone・iPad か（iPad の Safari は Mac と名乗るので、指で触れる画面かも見る） */
export const isIos = (ua: string, touch: number) => /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && touch > 1);
/** 同時に動かす数（端末のCPUの数から。メモリが足りなくならないよう4まで、iPhone・iPad は2まで） */
export const pxrWidth = (rounds: number, cores = navigator.hardwareConcurrency || 4, ios = isIos(navigator.userAgent, navigator.maxTouchPoints)) =>
  Math.max(1, Math.min(ios ? 2 : 4, cores - 1, rounds));

/** 仕事を width 個で分ける。1つ目が準備できなければ失敗にし、2つ目からは準備できた分だけで続ける。使えた数を返す */
export async function runPool<W>(width: number, boot: () => Promise<W>, work: (w: W) => Promise<void>): Promise<number> {
  const first = await boot();
  let used = 1;
  const more = Array.from({ length: width - 1 }, async () => {
    let w: W;
    try { w = await boot(); } catch { return; }
    used++;
    await work(w);
  });
  await Promise.all([work(first), ...more]);
  return used;
}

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
  const boot = async () => {
    const w = new Worker(new URL('./pxr.worker.ts', import.meta.url), { type: 'module' });
    workers.push(w);
    try { await ask(w, { model }); } catch (e) {
      w.terminate();
      const m = e instanceof Error ? e.message : String(e);
      throw /out of memory|failed to allocate/i.test(m) ? new Error('端末のメモリが足りず、pxrを動かせませんでした。アプリを一度閉じて開き直してから、もう一度お試しください', { cause: e }) : e;
    }
    return w;
  };
  const run = async (w: Worker) => {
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
  let used: number;
  try { used = await runPool(pxrWidth(rounds.length), boot, run); } finally { workers.forEach((w) => w.terminate()); }
  return { done: rounds.length - failed.length, failed, workers: used, ms: performance.now() - startedAt };
}
