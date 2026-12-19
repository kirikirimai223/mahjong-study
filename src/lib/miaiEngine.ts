// Miai の推論エンジン（Mikiri）を、ブラウザの中（Web Worker）で動かす。
// WebGPU が使える端末は WebGPU、使えない端末は WebAssembly で計算する（サーバーは使わない）。
// モデルの重み（約49MB、Miai Model License 1.0）は最初の1回だけ読み込み、端末に保存して次からはそれを使う
import { MikiriClient } from '../vendor/mikiri/index';
import { eastOnlyOf, seatRoundEvents, splitRounds, wantsOutcome, type MiaiBot, type MjaiEvent, type StepResult } from './mikiri';

/** 四麻のモデル（Miai 2612）。置き場所は VITE_MIAI_MODEL_URL で変えられる（ブラウザから読めるよう CORS が要る） */
export const MIAI_MODEL = {
  url: (import.meta.env.VITE_MIAI_MODEL_URL as string | undefined) || '/mikiri/models/riichi-4p-2612.safetensors',
  sha256: '00c647edef44bccef45b5df36ee5f2181fc6070bd26253968461dcb3892bae04',
  bytes: 51487700,
  cacheKey: 'miai-riichi-4p-2612',
};

export type EngineProgress = { stage: 'download' | 'start' | 'analyze'; done: number; total: number | null };
type Key = { seat: number; bot: MiaiBot; eastOnly: boolean };

/** 半荘の解析で同時に動かすエンジンの数（端末のCPUの数から。多すぎるとメモリが足りなくなるので4まで） */
export const poolSize = (cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0) =>
  Math.max(2, Math.min(4, (cores || 4) - 1));

let current: { key: string; clients: Promise<MikiriClient>[] } | null = null;

function createClient(k: Key, onProgress?: (p: EngineProgress) => void) {
  return MikiriClient.create({
    bot: k.bot, seat: k.seat, eastOnly: k.eastOnly, topK: 32,
    modelUrl: MIAI_MODEL.url, expectedSha256: MIAI_MODEL.sha256, cacheKey: MIAI_MODEL.cacheKey,
    wasmUrl: new URL('/mikiri/mikiri.mjs', location.origin).href,
    wgslUrl: new URL('/mikiri/mikiri_v1.wgsl', location.origin).href,
    onDownloadProgress: (done, total) => onProgress?.({ stage: 'download', done, total: total ?? MIAI_MODEL.bytes }),
  });
}

async function closeAll(clients: Promise<MikiriClient>[]) {
  await Promise.all(clients.map((c) => c.then((x) => x.close()).catch(() => {})));
}

/**
 * 席・モデルごとのエンジンを n 個まで用意する（席・モデルが変わったら作り直す）。
 * 1つ目で重みを読み込んで端末に保存し、2つ目からは保存したものを使う。
 * 2つ目からが作れなかった（メモリ不足など）ときは、作れた分だけで動かす
 */
async function engines(k: Key, n: number, onProgress?: (p: EngineProgress) => void): Promise<MikiriClient[]> {
  const key = JSON.stringify(k);
  if (current?.key !== key) {
    const old = current;
    current = null;
    if (old) await closeAll(old.clients);
    onProgress?.({ stage: 'start', done: 0, total: null });
    const first = createClient(k, onProgress);
    current = { key, clients: [first] };
    first.catch(() => { if (current?.clients[0] === first) current = null; });
  }
  const pool = current!;
  const ready = [await pool.clients[0]];
  while (pool.clients.length < n) pool.clients.push(createClient(k));
  for (const c of pool.clients.slice(1, n)) {
    try { ready.push(await c); } catch { break; }
  }
  if (ready.length < pool.clients.length && current === pool) {
    const extra = pool.clients.splice(ready.length);
    void closeAll(extra);
  }
  return ready;
}

/** いま使っている計算のしかた（webgpu・wasm）。まだ動かしていなければ null */
export async function engineBackend(): Promise<string | null> {
  try { return current ? (await current.clients[0]).backend : null; } catch { return null; }
}

/** いくつのエンジンで同時に解析したか（まだ動かしていなければ 0） */
export const engineCount = () => current?.clients.length ?? 0;

/**
 * 1局（start_game + 局の出来事）をエンジンに通す。
 * 判断がありうる出来事（自分のツモ・鳴きの後、ほかの家の打牌・加槓）ごとにまとめて送り、その答えを受け取る
 */
async function analyzeRound(c: MikiriClient, evs: MjaiEvent[], seat: number, onStep: () => void) {
  const steps: (StepResult | null)[] = evs.map(() => null);
  await c.resetHand();
  let from = 0;
  for (let i = 0; i < evs.length; i++) {
    if (!wantsOutcome(evs[i], seat) && i < evs.length - 1) continue;
    const want = wantsOutcome(evs[i], seat);
    steps[i] = (await c.feed(evs.slice(from, i + 1), { withOutcome: want })) as StepResult;
    from = i + 1;
    if (want) onStep();
  }
  return steps;
}

/**
 * 半荘の局（天鳳形式。1局ずつ、局の順）を、席 seat の目でエンジンに通す。
 * 局どうしは独立しているので、局を分けて複数のエンジンで同時に解析する（結果は1つずつ順に通したときと同じ）
 * 戻り値：出来事（start_game から）と、出来事ごとの答え（判断が無いところは null）
 */
export async function analyzeGame(rounds: unknown[], seat: number, bot: MiaiBot, names: string[], onProgress?: (p: EngineProgress) => void) {
  const start: MjaiEvent = { type: 'start_game', names };
  const perRound = rounds.map((r) => seatRoundEvents(r, seat));
  const evs: MjaiEvent[] = [start, ...perRound.flat()];
  const offsets: number[] = [];
  let o = 1;
  for (const r of perRound) { offsets.push(o); o += r.length; }
  const weights = perRound.map((r) => r.filter((e) => wantsOutcome(e, seat)).length);
  const total = weights.reduce((a, b) => a + b, 0);
  const clients = await engines({ seat, bot, eastOnly: eastOnlyOf(rounds) }, Math.min(poolSize(), rounds.length), onProgress);
  const steps: (StepResult | null)[] = evs.map(() => null);
  let done = 0;
  onProgress?.({ stage: 'analyze', done, total });
  const tick = () => onProgress?.({ stage: 'analyze', done: ++done, total });
  await Promise.all(splitRounds(weights, clients.length).map(async (group, g) => {
    for (const ri of group) {
      const local = await analyzeRound(clients[g], [start, ...perRound[ri]], seat, tick);
      for (let j = 1; j < local.length; j++) if (wantsOutcome(perRound[ri][j - 1], seat)) steps[offsets[ri] + j - 1] = local[j];
    }
  }));
  return { evs, steps };
}

/** 局の出来事（start_kyoku から）の upto 番目の局面だけを評価する（もしも局面用） */
export async function evalAt(roundEvs: MjaiEvent[], upto: number, seat: number, bot: MiaiBot, eastOnly: boolean, names: string[], onProgress?: (p: EngineProgress) => void): Promise<StepResult> {
  const [c] = await engines({ seat, bot, eastOnly }, 1, onProgress);
  await c.resetHand();
  const r = await c.feed([{ type: 'start_game', names }, ...roundEvs.slice(0, upto + 1)], { withOutcome: true });
  return r as StepResult;
}
