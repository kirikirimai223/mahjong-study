// 振り返りの評価欄で、AI（NAGAのタイプ）を上から並べる順の計算。画面の並べ替えから使う

/** list の from 番目を to 番目へ動かした新しい配列（間の項目は1つずつずれる） */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const dest = Math.max(0, Math.min(out.length - 1, to));
  const [it] = out.splice(from, 1);
  out.splice(dest, 0, it);
  return out;
}

/**
 * この局に出ているタイプ（shown、今の並び順）の from 番目を to 番目へ動かし、保存する並び順を返す。
 * この局に無いタイプの順は、前の並び順のまま後ろに残す
 */
export function reorderTypes(shown: readonly string[], order: readonly string[], from: number, to: number): string[] {
  const moved = moveItem(shown, from, to);
  return [...moved, ...order.filter((n) => !moved.includes(n))];
}

/**
 * つかんだ行を dy（px、下が＋）動かしたときに入る位置。行の高さ rowH（間の隙間込み）の半分を越えたら隣へ
 */
export function dropIndex(from: number, dy: number, rowH: number, count: number): number {
  if (rowH <= 0 || count <= 0) return from;
  return Math.max(0, Math.min(count - 1, from + Math.round(dy / rowH)));
}
