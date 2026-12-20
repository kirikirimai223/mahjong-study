// Miai の推論エンジン（Mikiri）を、ブラウザの中（Web Worker）で動かす。
// 計算は WebAssembly でする（サーバーは使わない）。WebGPU は出来事ごとに端末の GPU とやり取りするので、こちらの方が遅かった（2026-12-20 に PC で計測）。
// モデルの重み（約49MB、Miai Model License 1.0）は最初の1回だけ読み込み、端末に保存して次からはそれを使う
import { MikiriClient } from '../vendor/mikiri/index';
import { eastOnlyOf, seatRoundEvents, stepsToSummary, wantsOutcome, type MiaiBot, type MjaiEvent, type StepResult } from './mikiri';
import { emitMiaiAttached, getMiaiJob, jobTasks, loadMiaiPlan, planWithout, saveMiaiPlan, setMiaiJob, taskKey, type MiaiPlan, type MiaiTask } from './miaiJob';

/** 四麻のモデル（Miai 2612）。置き場所は VITE_MIAI_MODEL_URL で変えられる（ブラウザから読めるよう CORS が要る）。モデルを替えたら whatIfStore の KEY も上げる */
export const MIAI_MODEL = {
  url: (import.meta.env.VITE_MIAI_MODEL_URL as string | undefined) || '/mikiri/models/riichi-4p-2612.safetensors',
  sha256: '00c647edef44bccef45b5df36ee5f2181fc6070bd26253968461dcb3892bae04',
  bytes: 51487700,
  cacheKey: 'miai-riichi-4p-2612',
};

export type EngineProgress = { stage: 'download' | 'start' | 'analyze'; done: number; total: number | null };
type Conf = { seat: number; bot: MiaiBot; eastOnly: boolean };

/** 同時に動かすエンジンの数（端末のCPUの数から。多すぎるとメモリが足りなくなるので4まで） */
export const poolSize = (cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : 0) =>
  Math.max(2, Math.min(4, (cores || 4) - 1));

/**
 * エンジン（Web Worker）。重みは読み込んだまま、席・モデルは configure で切り替える。
 * 1つのエンジンは同時に1つの仕事しかできないので、使うときは借りて、終わったら返す
 */
type Slot = { client: MikiriClient; conf: string };
const slots: Slot[] = [];
const free: Slot[] = [];
const waiters: { resolve: (s: Slot) => void; urgent: boolean }[] = [];
let first: Promise<Slot> | null = null;
let growing: Promise<void> | null = null;

function createClient(c: Conf, onProgress?: (p: EngineProgress) => void) {
  return MikiriClient.create({
    bot: c.bot, seat: c.seat, eastOnly: c.eastOnly, topK: 32,
    modelUrl: MIAI_MODEL.url, expectedSha256: MIAI_MODEL.sha256, cacheKey: MIAI_MODEL.cacheKey,
    backend: 'wasm',
    // 部品を作り直したら、フォルダの名前も変える（端末に残った古い .mjs と新しい .wasm が混ざると動かないため）
    wasmUrl: new URL('/mikiri/v2612-2/mikiri.mjs', location.origin).href,
    onDownloadProgress: (done, total) => onProgress?.({ stage: 'download', done, total: total ?? MIAI_MODEL.bytes }),
  });
}

function release(s: Slot) {
  const w = waiters.shift();
  if (w) w.resolve(s); else free.push(s);
}

/** 1つ目のエンジン（重みを読み込んで端末に保存する）。失敗したら次に呼んだときにやり直す */
async function ensureFirst(c: Conf, onProgress?: (p: EngineProgress) => void) {
  if (!first) {
    onProgress?.({ stage: 'start', done: 0, total: null });
    first = createClient(c, onProgress).then((client) => {
      const s = { client, conf: JSON.stringify(c) };
      slots.push(s);
      release(s);
      return s;
    });
    first.catch(() => { first = null; });
  }
  await first;
}

/** エンジンを n 個まで増やす（2つ目からは端末に保存した重みを使う。作れなかったら、そこで止める） */
function grow(n: number, c: Conf) {
  if (growing || slots.length >= n) return growing;
  growing = (async () => {
    while (slots.length < n) {
      try {
        const s = { client: await createClient(c), conf: JSON.stringify(c) };
        slots.push(s);
        release(s);
      } catch { break; }
    }
  })().finally(() => { growing = null; });
  return growing;
}

/** 空いているエンジンを借りる（urgent：もしも局面など、半荘の解析より先に回す） */
async function borrow(c: Conf, urgent = false): Promise<Slot> {
  const s = free.shift() ?? await new Promise<Slot>((resolve) => { if (urgent) waiters.unshift({ resolve, urgent }); else waiters.push({ resolve, urgent }); });
  const key = JSON.stringify(c);
  if (s.conf !== key) {
    try { await s.client.configure({ ...c, topK: 32 }); s.conf = key; } catch (e) { release(s); throw e; }
  }
  return s;
}

/** いま使っている計算のしかた（webgpu・wasm）。まだ動かしていなければ null */
export async function engineBackend(): Promise<string | null> {
  return slots[0]?.client.backend ?? null;
}

/** 動かしているエンジンの数 */
export const engineCount = () => slots.length;

/**
 * 1局（start_game + 局の出来事）をエンジンに通す。
 * 判断がありうる出来事（自分のツモ・鳴きの後、ほかの家の打牌・加槓）ごとにまとめて送り、その答えを受け取る
 */
async function analyzeRound(c: MikiriClient, evs: MjaiEvent[], seat: number, onStep: () => void) {
  const steps: (StepResult | null)[] = evs.map(() => null);
  await c.resetHand();
  let from = 0;
  for (let i = 0; i < evs.length; i++) {
    if (!wantsOutcome(evs[i], seat)) continue;
    steps[i] = (await c.feed(evs.slice(from, i + 1), { withOutcome: true })) as StepResult;
    from = i + 1;
    onStep();
  }
  return steps;
}

export type JobRound = { id: string; kyoku: number; honba: number; json: unknown };

/**
 * 半荘の解析を始める（画面を移っても続く）。局 × モデルを、東1局A → 東1局B → 東2局A … の順に、
 * 空いたエンジンから取りかかる。1つ終わるたびに局に保存して知らせる。すべて終わったら戻る
 */
export async function startMiaiJob(opts: { rounds: JobRound[]; seat: number; bots: MiaiBot[]; names: string[]; onProgress?: (p: EngineProgress) => void; left?: string[] }) {
  if (getMiaiJob()?.running) throw new Error('ほかの半荘をMiaiで解析しています。終わってから始めてください');
  const { rounds, seat, bots, names } = opts;
  // 再開のときは、残っている分だけ（ほかは済み）
  const eastOnly = eastOnlyOf(rounds.map((r) => r.json));
  const start: MjaiEvent = { type: 'start_game', names };
  const byId = new Map(rounds.map((r) => [r.id, r]));
  const left = opts.left ? new Set(opts.left) : null;
  const tasks = jobTasks(rounds, bots).map((t) => (left && !left.has(taskKey(t)) ? { ...t, state: 'done' as const } : t));
  const todo = tasks.flatMap((t, i) => (t.state === 'wait' ? [i] : []));
  // アプリを閉じても続きから再開できるよう、残りを端末に覚えておく
  let plan: MiaiPlan = { roundIds: rounds.map((r) => r.id), seat, bots, names, left: todo.map((i) => taskKey(tasks[i])), startedAt: Date.now() };
  saveMiaiPlan(plan);
  const finish = (i: number) => { plan = planWithout(plan, taskKey(tasks[i])); saveMiaiPlan(plan); };
  const evsOf = new Map(rounds.map((r) => [r.id, [start, ...seatRoundEvents(r.json, seat)]]));
  const total = todo.reduce((a, i) => a + evsOf.get(tasks[i].roundId)!.filter((e) => wantsOutcome(e, seat)).length, 0);
  setMiaiJob({ roundIds: rounds.map((r) => r.id), seat, name: names[seat], bots, tasks, done: 0, total, running: true, startedAt: Date.now(), resumed: !!left });
  const mark = (i: number, t: Partial<MiaiTask>) => setMiaiJob((j) => ({ ...j, tasks: j.tasks.map((x, k) => (k === i ? { ...x, ...t } : x)) }));
  const tick = () => setMiaiJob((j) => ({ ...j, done: j.done + 1 }));
  try {
    await ensureFirst({ seat, bot: bots[0], eastOnly }, opts.onProgress);
    const width = Math.min(poolSize(), todo.length);
    void grow(width, { seat, bot: bots[0], eastOnly });
    const { attachSummaryToRounds } = await import('./naga');
    let next = 0;
    const saves: Promise<void>[] = [];
    const runner = async () => {
      for (;;) {
        if (getMiaiJob()?.stopping || next >= todo.length) return;
        const i = todo[next++];
        const t = tasks[i];
        const conf = { seat, bot: t.bot, eastOnly };
        mark(i, { state: 'run' });
        let slot: Slot | null = null;
        try {
          slot = await borrow(conf);
          const evs = evsOf.get(t.roundId)!;
          const steps = await analyzeRound(slot.client, evs, seat, tick);
          release(slot); slot = null;
          const sum = stepsToSummary(evs, steps, seat, t.bot, names);
          const r = byId.get(t.roundId)!;
          saves.push(attachSummaryToRounds('other', sum, '', [r], undefined, true).then((n) => {
            if (!n.attached) throw new Error('牌譜と合わず、付けられませんでした');
            mark(i, { state: 'done' });
            finish(i);
            emitMiaiAttached(t.roundId);
          }).catch((e) => { finish(i); mark(i, { state: 'error', error: e instanceof Error ? e.message : String(e) }); }));
        } catch (e) {
          if (slot) release(slot);
          finish(i);
          mark(i, { state: 'error', error: e instanceof Error ? e.message : String(e) });
        }
      }
    };
    // 走らせる数はエンジンの数（増えるのを待たずに、1つ目から取りかかる）
    const runners = Array.from({ length: width }, runner);
    await Promise.all(runners);
    await Promise.all(saves);
    // 止めたときは、残りを忘れる（次に開いても再開しない）
    if (getMiaiJob()?.stopping) saveMiaiPlan(null);
    setMiaiJob((j) => ({ ...j, running: false, finishedAt: Date.now(), backend: slots[0]?.client.backend ?? null, engines: slots.length }));
  } catch (e) {
    setMiaiJob((j) => ({ ...j, running: false, finishedAt: Date.now(), error: e instanceof Error ? e.message : String(e) }));
    throw e;
  }
  return getMiaiJob()!;
}

/** 解析を止める（いま解析している局が終わったら止まる。残りは再開しない） */
export function stopMiaiJob() {
  if (!getMiaiJob()?.running) return;
  setMiaiJob((j) => ({ ...j, stopping: true }));
  saveMiaiPlan(null);
}

/**
 * アプリを閉じる前の解析が残っていれば、続きから再開する（アプリを開いたときに呼ぶ）。
 * 局の牌譜は読み直す。消された局は除く
 */
export async function resumeMiaiJob() {
  const plan = loadMiaiPlan();
  if (!plan || getMiaiJob()?.running) return null;
  const { supabase } = await import('./supabase');
  const r = await supabase.from('study_rounds').select('id, kyoku, honba, tenhou_json').in('id', plan.roundIds);
  if (r.error) return null;
  const rounds = ((r.data ?? []) as (Omit<JobRound, 'json'> & { tenhou_json: unknown })[]).filter((x) => x.tenhou_json)
    .map((x) => ({ id: x.id, kyoku: x.kyoku, honba: x.honba, json: x.tenhou_json }));
  const ids = new Set(rounds.map((x) => x.id));
  const left = plan.left.filter((k) => ids.has(k.slice(0, k.lastIndexOf(':'))));
  if (!left.length) { saveMiaiPlan(null); return null; }
  return startMiaiJob({ rounds, seat: plan.seat, bots: plan.bots, names: plan.names, left });
}

/** 局の出来事（start_kyoku から）の upto 番目の局面だけを評価する（もしも局面用） */
export async function evalAt(roundEvs: MjaiEvent[], upto: number, seat: number, bot: MiaiBot, eastOnly: boolean, names: string[], onProgress?: (p: EngineProgress) => void): Promise<StepResult> {
  const conf = { seat, bot, eastOnly };
  await ensureFirst(conf, onProgress);
  const s = await borrow(conf, true);
  try {
    await s.client.resetHand();
    const r = await s.client.feed([{ type: 'start_game', names }, ...roundEvs.slice(0, upto + 1)], { withOutcome: true });
    return r as StepResult;
  } finally { release(s); }
}
