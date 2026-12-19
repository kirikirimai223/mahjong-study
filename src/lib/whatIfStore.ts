// もしも局面の変え方（パターン）と解析の結果を、この端末の中（localStorage）に残す。
// 局面は、牌譜の中身（局の始めからその局面までの出来事）で見分ける。牌譜を直したら別の局面になり、古い結果は出ない
import type { MiaiBot, MjaiEvent } from './mikiri';
import { NO_EDITS, type WhatIfEdits, type WhatIfRow } from './whatIf';

/** 解析の結果。ms：かかった時間、backend：計算のしかた（webgpu・wasm） */
export type Eval = { rows: WhatIfRow[]; ms: number; backend: string | null };
/** もしもの変え方1つと、その結果（まだ解析していない・変えた後なら null） */
export type Pattern = { id: number; edits: WhatIfEdits; res: Eval | null };
/** 1つの局面で残すもの。orig：元の局面の結果 */
export type SavedWhatIf = { patterns: Pattern[]; curId: number; bot: MiaiBot; orig: Eval | null };

// 保存の形か Miai のモデル（miaiEngine の MIAI_MODEL）を変えたら数字を上げる（前の結果は読まない）
const KEY = 'whatif:1';
/** 残しておく局面の数（古いものから消す） */
export const MAX_SAVED = 60;
type Store = Record<string, SavedWhatIf & { at: number }>;

function read(): Store {
  try { return (JSON.parse(localStorage.getItem(KEY) ?? 'null') as Store | null) ?? {}; } catch { return {}; }
}
function write(s: Store) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* 保存できなくても、開いている間は使える */ }
}

/** 局面の名前：席・東風戦か・局の始めから upto までの出来事から作る */
export function whatIfKey(evs: MjaiEvent[], seat: number, upto: number, eastOnly: boolean): string {
  const s = JSON.stringify([seat, eastOnly, evs.slice(0, upto + 1)]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return `${h.toString(36)}-${s.length}`;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const loadWhatIf = (key: string): SavedWhatIf | null => read()[key] ?? null;

/** 残す。何も変えていない（元に戻した）なら、残っていたものを消す */
export function saveWhatIf(key: string, x: SavedWhatIf, now = Date.now()) {
  const s = read();
  if (x.patterns.every((p) => same(p.edits, NO_EDITS))) {
    if (key in s) { delete s[key]; write(s); }
    return;
  }
  s[key] = { ...x, at: now };
  const old = Object.keys(s).sort((a, b) => s[b].at - s[a].at).slice(MAX_SAVED);
  for (const k of old) delete s[k];
  write(s);
}

/** 解析が終わったパターンの結果を足す（解析中に別の局面へ移っても残るように）。その間に変え方やモデルが変わっていたら足さない */
export function saveResult(key: string, bot: MiaiBot, p: Pattern, res: Eval) {
  const s = read();
  const x = s[key];
  if (!x || x.bot !== bot) return;
  const hit = x.patterns.find((y) => y.id === p.id && same(y.edits, p.edits));
  if (hit) { hit.res = res; write(s); }
}
