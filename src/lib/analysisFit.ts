// 取り込む解析が、この局の牌譜を解析したものか確かめる（別の対局の解析を付けてしまわないように）
import { parseTenhou } from '../core/tenhou';
import { replayFrames } from '../core/replay';
import { tileToMjai, type NagaKyoku } from './naga';

/**
 * 解析の打牌と、局の牌譜の打牌の照らし合わせ。
 * checked：照らし合わせた打牌の数、same：同じ牌だった数。
 * ok：合っていれば true、合わなければ false、牌譜が無いなどで確かめられなければ null
 */
export type AnalysisFit = { checked: number; same: number; ok: boolean | null };

/** これ以上の割合の打牌が同じなら、同じ対局の解析とみなす（読み取りの小さなずれは許す） */
export const FIT_MIN = 0.9;

const kind = (p: string) => p.replace(/r$/, '');

/** 解析の局（kyoku）の「実際の打牌」が、局の牌譜（天鳳形式。1局分）の打牌と同じか */
export function analysisFit(k: NagaKyoku, tenhouJson: unknown): AnalysisFit {
  if (!tenhouJson || !k.decisions.length) return { checked: 0, same: 0, ok: null };
  let frames;
  try { frames = replayFrames(parseTenhou(JSON.stringify(tenhouJson))); } catch { return { checked: 0, same: 0, ok: null }; }
  const at = new Map(frames.map((f) => [`${f.seat}-${f.discardIndex}`, f]));
  let same = 0;
  for (const d of k.decisions) {
    const f = at.get(`${d.seat}-${d.discardIndex}`);
    // 牌譜には無い打牌（河の長さが違う）も、合わない打牌として数える
    if (f && f.tile && kind(tileToMjai(f.tile)) === kind(d.real)) same++;
  }
  const checked = k.decisions.length;
  return { checked, same, ok: same / checked >= FIT_MIN };
}

/** 合わなかったときの知らせ */
export function misfitText(fit: AnalysisFit, where = 'この局'): string {
  return `${where}の牌譜と、解析の打牌が合いません（${fit.checked}打のうち同じ打牌は${fit.same}打）。別の対局の解析ではないか確かめてください`;
}
