// 局の難しさ：その家の打牌のうち、AIどうしで1番手が割れた打牌（勝負所）の割合で ★1〜★5 を付ける。
// 2つ以上のAI（NAGA・極雀・Miai・epsilon）にかけた局だけで出す（1つのAIのタイプどうしだけでは割れ方が少なく見えるため）
import type { NagaKyoku } from './naga';

/** 解析のレポートID → どのAIのものか（NAGA・極雀・Miai・epsilon） */
export function aiSite(reportId: string): string {
  if (reportId.startsWith('gokujan:')) return '極雀';
  if (reportId.startsWith('miai:')) return 'Miai';
  if (reportId.startsWith('epsilon')) return 'epsilon';
  return 'NAGA';
}

/** n：数えた打牌の数。split：AIの1番手が割れた打牌（勝負所）の数。level：★の数（1〜5） */
export type Difficulty = { seat: number; n: number; split: number; level: number };

/** ★の境目（勝負所の割合）。実データ（2つ以上のAIにかけた局、2026年12月）でほどよく分かれる線 */
const LEVELS = [0.2, 0.35, 0.5, 0.65];
/** AIが全員この推奨度以上で同じ牌を推す打牌は、迷いようがない（立直後のツモ切りなど）ので数えない */
const FORCED_P = 0.98;
/** 数えた打牌がこれより少ない局は、★を出さない（すぐ終わった局） */
export const MIN_DECISIONS = 4;

const kind = (p: string) => p.replace(/r$/, '');

/** その家の、局の難しさ。数えられる打牌が少なければ null */
export function seatDifficulty(kyoku: NagaKyoku, seat: number): Difficulty | null {
  let n = 0;
  let split = 0;
  for (const d of kyoku.decisions) {
    if (d.seat !== seat) continue;
    const idx = d.pred.map((p, i) => (p == null ? -1 : i)).filter((i) => i >= 0);
    // 2つ以上のタイプが答えている打牌だけ比べられる
    if (idx.length < 2) continue;
    const isSplit = new Set(idx.map((i) => kind(d.pred[i]!))).size > 1;
    const forced = !isSplit && idx.every((i) => (d.top[i]?.[0]?.p ?? 0) >= FORCED_P);
    if (forced) continue;
    n++;
    if (isSplit) split++;
  }
  if (n < MIN_DECISIONS) return null;
  const rate = split / n;
  return { seat, n, split, level: 1 + LEVELS.filter((x) => rate >= x).length };
}

/** 局の難しさ（家ごと）。2つ以上のAIにかけた局でなければ null */
export function kyokuDifficulty(ai: { types: string[]; kyoku: NagaKyoku; sites?: string[] } | null | undefined): (Difficulty | null)[] | null {
  if (!ai || new Set(ai.sites ?? []).size < 2) return null;
  return [0, 1, 2, 3].map((s) => seatDifficulty(ai.kyoku, s));
}

export const stars = (level: number) => '★'.repeat(level) + '☆'.repeat(5 - level);
