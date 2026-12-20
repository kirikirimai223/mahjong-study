// pxr の計算をする Web Worker。1つの Worker が1局ずつ受け持つ
import * as ort from 'onnxruntime-web/wasm';
import featuresUrl from '../vendor/pxr/pxrweb.wasm?url';
import { loadFeatures, prepareRound, PxrModel, unpackModel } from './pxrModel';
import type { PxrDecision, PxrOutput } from './pxr';
import type { MjaiEvent } from './mikiri';

export type PxrRequest = { model: ArrayBuffer } | { events: MjaiEvent[]; seat: number };
export type PxrReply = { ready: true } | { decisions: PxrDecision[]; outputs: PxrOutput[] } | { error: string };

// 1つの Worker は1つのスレッドで計算する（速くするのは Worker の数で）
ort.env.wasm.numThreads = 1;
let engine: { features: Awaited<ReturnType<typeof loadFeatures>>; model: PxrModel } | null = null;
const reply = (m: PxrReply) => postMessage(m);

onmessage = async ({ data }: MessageEvent<PxrRequest>) => {
  try {
    if ('model' in data) {
      const res = await fetch(featuresUrl);
      if (!res.ok) throw new Error(`計算の部品を読み込めませんでした（${res.status}）`);
      engine = { features: await loadFeatures(await res.arrayBuffer()), model: await PxrModel.create(ort, unpackModel(data.model)) };
      reply({ ready: true });
      return;
    }
    if (!engine) throw new Error('pxr の準備ができていません');
    const steps = prepareRound(engine.features, data.events, data.seat);
    const outputs: PxrOutput[] = [];
    for (const s of steps) outputs.push(await engine.model.step(s));
    reply({ decisions: steps.map(({ event, kind, legal, move }) => ({ event, kind, legal, move })), outputs });
  } catch (e) { reply({ error: e instanceof Error ? e.message : String(e) }); }
};
