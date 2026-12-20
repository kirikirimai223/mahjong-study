// pxr の計算をする Web Worker。1つの Worker が1局ずつ受け持つ
import * as ort from 'onnxruntime-web/wasm';
import featuresUrl from '../vendor/pxr/pxrweb.wasm?url';
import { loadFeatures, prepareRound, PxrModel, unpackModel } from './pxrModel';
import type { PxrDecision, PxrOutput } from './pxr';
import type { MjaiEvent } from './mikiri';
import { cappedMemory } from './wasmMemory';

export type PxrRequest = { model: ArrayBuffer } | { events: MjaiEvent[]; seat: number };
export type PxrReply = { ready: true } | { decisions: PxrDecision[]; outputs: PxrOutput[] } | { error: string };

// 1つの Worker は1つのスレッドで計算する（速くするのは Worker の数で）
ort.env.wasm.numThreads = 1;
// 半荘を解析して使うのは110MBほど（2026-12-20 に計測）。メモリは最初のモデルを読むときに作られるので、その前に上限を下げる
WebAssembly.Memory = cappedMemory(WebAssembly.Memory, 256);
let engine: { wasm: ArrayBuffer; features: Awaited<ReturnType<typeof loadFeatures>>; model: PxrModel } | null = null;
const reply = (m: PxrReply) => postMessage(m);

onmessage = async ({ data }: MessageEvent<PxrRequest>) => {
  try {
    if ('model' in data) {
      const res = await fetch(featuresUrl);
      if (!res.ok) throw new Error(`計算の部品を読み込めませんでした（${res.status}）`);
      const wasm = await res.arrayBuffer();
      engine = { wasm, features: await loadFeatures(wasm), model: await PxrModel.create(ort, unpackModel(data.model)) };
      reply({ ready: true });
      return;
    }
    if (!engine) throw new Error('pxr の準備ができていません');
    let steps: ReturnType<typeof prepareRound>;
    // 読めない局があったら、部品を作り直してから次の局へ進む
    try { steps = prepareRound(engine.features, data.events, data.seat); } catch (e) { engine.features = await loadFeatures(engine.wasm); throw e; }
    const outputs: PxrOutput[] = [];
    for (const s of steps) outputs.push(await engine.model.step(s));
    reply({ decisions: steps.map(({ event, kind, legal, move }) => ({ event, kind, legal, move })), outputs });
  } catch (e) { reply({ error: e instanceof Error ? e.message : String(e) }); }
};
