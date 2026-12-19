// Miai の推論エンジン（Mikiri）を、ブラウザの中（Web Worker）で動かす。
// WebGPU が使える端末は WebGPU、使えない端末は WebAssembly で計算する（サーバーは使わない）。
// モデルの重み（約49MB、Miai Model License 1.0）は最初の1回だけ読み込み、端末に保存して次からはそれを使う
import { MikiriClient } from '../vendor/mikiri/index';
import { eastOnlyOf, seatRoundEvents, wantsOutcome, type MiaiBot, type MjaiEvent, type StepResult } from './mikiri';

/** 四麻のモデル（Miai 2612）。置き場所は VITE_MIAI_MODEL_URL で変えられる（ブラウザから読めるよう CORS が要る） */
export const MIAI_MODEL = {
  url: (import.meta.env.VITE_MIAI_MODEL_URL as string | undefined) || '/mikiri/models/riichi-4p-2612.safetensors',
  sha256: '00c647edef44bccef45b5df36ee5f2181fc6070bd26253968461dcb3892bae04',
  bytes: 51487700,
  cacheKey: 'miai-riichi-4p-2612',
};

export type EngineProgress = { stage: 'download' | 'start' | 'analyze'; done: number; total: number | null };
type Key = { seat: number; bot: MiaiBot; eastOnly: boolean };

let current: { key: string; client: Promise<MikiriClient> } | null = null;

/** 席・モデルごとのエンジン（席・モデルが変わったら作り直す。重みは端末に保存したものを使う） */
async function engine(k: Key, onProgress?: (p: EngineProgress) => void): Promise<MikiriClient> {
  const key = JSON.stringify(k);
  if (current?.key === key) return current.client;
  const old = current;
  current = null;
  if (old) await old.client.then((c) => c.close()).catch(() => {});
  onProgress?.({ stage: 'start', done: 0, total: null });
  const client = MikiriClient.create({
    bot: k.bot, seat: k.seat, eastOnly: k.eastOnly, topK: 32,
    modelUrl: MIAI_MODEL.url, expectedSha256: MIAI_MODEL.sha256, cacheKey: MIAI_MODEL.cacheKey,
    wasmUrl: new URL('/mikiri/mikiri.mjs', location.origin).href,
    wgslUrl: new URL('/mikiri/mikiri_v1.wgsl', location.origin).href,
    onDownloadProgress: (done, total) => onProgress?.({ stage: 'download', done, total: total ?? MIAI_MODEL.bytes }),
  });
  current = { key, client };
  client.catch(() => { if (current?.client === client) current = null; });
  return client;
}

/** いま使っている計算のしかた（webgpu・wasm）。まだ動かしていなければ null */
export async function engineBackend(): Promise<string | null> {
  try { return current ? (await current.client).backend : null; } catch { return null; }
}

/**
 * 半荘の局（天鳳形式。1局ずつ、局の順）を、席 seat の目でエンジンに通す。
 * 判断がありうる出来事（自分のツモ・鳴きの後、ほかの家の打牌・加槓）ごとにまとめて送り、その答えを受け取る
 * 戻り値：出来事（start_game から）と、出来事ごとの答え（判断が無いところは null）
 */
export async function analyzeGame(rounds: unknown[], seat: number, bot: MiaiBot, names: string[], onProgress?: (p: EngineProgress) => void) {
  const c = await engine({ seat, bot, eastOnly: eastOnlyOf(rounds) }, onProgress);
  const evs: MjaiEvent[] = [{ type: 'start_game', names }];
  for (const r of rounds) evs.push(...seatRoundEvents(r, seat));
  const total = evs.filter((e) => wantsOutcome(e, seat)).length;
  const steps: (StepResult | null)[] = evs.map(() => null);
  await c.resetHand();
  let from = 0;
  let done = 0;
  for (let i = 0; i < evs.length; i++) {
    if (!wantsOutcome(evs[i], seat) && i < evs.length - 1) continue;
    const r = await c.feed(evs.slice(from, i + 1), { withOutcome: wantsOutcome(evs[i], seat) });
    steps[i] = r as StepResult;
    from = i + 1;
    onProgress?.({ stage: 'analyze', done: ++done, total });
  }
  return { evs, steps };
}

/** 局の出来事（start_kyoku から）の upto 番目の局面だけを評価する（もしも局面用） */
export async function evalAt(roundEvs: MjaiEvent[], upto: number, seat: number, bot: MiaiBot, eastOnly: boolean, names: string[], onProgress?: (p: EngineProgress) => void): Promise<StepResult> {
  const c = await engine({ seat, bot, eastOnly }, onProgress);
  await c.resetHand();
  const r = await c.feed([{ type: 'start_game', names }, ...roundEvs.slice(0, upto + 1)], { withOutcome: true });
  return r as StepResult;
}
