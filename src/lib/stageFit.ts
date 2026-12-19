// 振り返りの卓：得点ボード・AIの評価・局面の切り替えなどを除いた残りの高さに卓が収まる幅（px）を出す。
// vh＝画面の高さ、top＝ヘッダーの下端、others＝卓以外の高さの合計、maxW＝置ける幅、ratio＝卓の 高さ÷幅
export function fitTableWidth({ vh, top, others, maxW, ratio, min = 200 }: { vh: number; top: number; others: number; maxW: number; ratio: number; min?: number }): number {
  const room = vh - top - others - 4;
  const w = Math.floor(Math.min(maxW, room / (ratio > 0 ? ratio : 1)));
  return Math.max(Math.min(min, maxW), w);
}
