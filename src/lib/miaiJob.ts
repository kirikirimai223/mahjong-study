// jandemy の中で動かす Miai の解析（半荘ぶん）の進み具合。画面を移っても解析は続き、
// 局・モデルの解析が1つ終わるたびに保存して知らせる（振り返り画面はそれを受けて、開き直さなくても表示を更新する）。
// ここはエンジンを読み込まない軽いところ（解析を動かすのは miaiEngine.ts の startMiaiJob）
import { useSyncExternalStore } from 'react';
import type { MiaiBot } from './mikiri';

export type MiaiTask = { roundId: string; kyoku: number; honba: number; bot: MiaiBot; state: 'wait' | 'run' | 'done' | 'error'; error?: string };
export type MiaiJob = {
  /** 解析している半荘の局（id） */
  roundIds: string[];
  seat: number;
  name: string;
  bots: MiaiBot[];
  /** 局 × モデル。東1局A → 東1局B → 東2局A … の順に始める */
  tasks: MiaiTask[];
  /** 判断の数（進み具合の表示用） */
  done: number;
  total: number;
  running: boolean;
  startedAt: number;
  finishedAt?: number;
  backend?: string | null;
  engines?: number;
  error?: string;
};

let job: MiaiJob | null = null;
const listeners = new Set<() => void>();
const attachedListeners = new Set<(roundId: string) => void>();

export const getMiaiJob = () => job;
export function setMiaiJob(next: MiaiJob | null | ((j: MiaiJob) => MiaiJob)) {
  job = typeof next === 'function' ? (job ? next(job) : null) : next;
  for (const f of listeners) f();
}
export function subscribeMiaiJob(f: () => void) {
  listeners.add(f);
  return () => { listeners.delete(f); };
}
/** 局に解析を1つ付けたとき（振り返り画面が読み直す） */
export function onMiaiAttached(f: (roundId: string) => void) {
  attachedListeners.add(f);
  return () => { attachedListeners.delete(f); };
}
export function emitMiaiAttached(roundId: string) {
  for (const f of attachedListeners) f(roundId);
}
export const useMiaiJob = () => useSyncExternalStore(subscribeMiaiJob, getMiaiJob, getMiaiJob);

/** 局・モデルの解析を、始める順（局の順、局の中はモデルの順）に並べる */
export function jobTasks(rounds: { id: string; kyoku: number; honba: number }[], bots: MiaiBot[]): MiaiTask[] {
  return [...rounds].sort((a, b) => a.kyoku - b.kyoku || a.honba - b.honba)
    .flatMap((r) => bots.map((bot) => ({ roundId: r.id, kyoku: r.kyoku, honba: r.honba, bot, state: 'wait' as const })));
}

const KYOKU = ['東', '南', '西', '北'];
export const roundLabel = (kyoku: number, honba: number) => `${KYOKU[Math.floor(kyoku / 4)]}${(kyoku % 4) + 1}局${honba ? `${honba}本場` : ''}`;

/** 進み具合の一言：「東3局のMiai B を解析しています（4/16）」など */
export function jobLine(j: MiaiJob): string {
  const fin = j.tasks.filter((t) => t.state === 'done').length;
  const n = j.tasks.length;
  if (!j.running) {
    const bad = j.tasks.filter((t) => t.state === 'error').length;
    return bad ? `Miaiの解析が終わりました（${fin}/${n}。${bad}つは失敗しました）` : `Miaiの解析が終わりました（${fin}/${n}）`;
  }
  const now = j.tasks.filter((t) => t.state === 'run');
  const head = now.length ? `${roundLabel(now[0].kyoku, now[0].honba)}${now.length > 1 ? 'など' : ''}を解析しています` : 'Miaiを準備しています';
  return `${head}（${fin}/${n}）。終わった局から順に見られます`;
}
