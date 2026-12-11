// 翻と符から和了の点数を出す（結果の入力のダイヤル用）。点数表記は天鳳の書き方に合わせる
export const HAN_STEPS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
export const FU_STEPS = [20, 25, 30, 40, 50, 60, 70, 80, 90, 100, 110];

const up = (v: number) => Math.ceil(v / 100) * 100;

/** 基本点と、満貫以上ならその名前 */
export function basePoints(han: number, fu: number): { base: number; limit: string } {
  if (han >= 13) return { base: 8000, limit: '役満' };
  if (han >= 11) return { base: 6000, limit: '三倍満' };
  if (han >= 8) return { base: 4000, limit: '倍満' };
  if (han >= 6) return { base: 3000, limit: '跳満' };
  const b = fu * 2 ** (han + 2);
  if (han >= 5 || b >= 2000) return { base: 2000, limit: '満貫' };
  return { base: b, limit: '' };
}

export type AgariInput = { han: number; fu: number; winner: number; from: number; dealer: number; honba: number; kyotaku: number };
export type AgariScore = { points: string; deltas: number[]; total: number; limit: string };

/** 席ごとの収支（本場・供託を含む）と、天鳳の点数表記（本場・供託は含まない） */
export function agariScore({ han, fu, winner, from, dealer, honba, kyotaku }: AgariInput): AgariScore {
  const { base, limit } = basePoints(han, fu);
  const head = limit || `${fu}符${han}飜`;
  const deltas = [0, 0, 0, 0];
  const isDealer = winner === dealer;
  let points: string;
  if (winner !== from) {
    const pay = up(base * (isDealer ? 6 : 4));
    points = `${head}${pay}点`;
    deltas[from] -= pay + 300 * honba;
  } else if (isDealer) {
    const each = up(base * 2);
    points = `${head}${each}点∀`;
    for (let s = 0; s < 4; s++) if (s !== winner) deltas[s] -= each + 100 * honba;
  } else {
    const ko = up(base), oya = up(base * 2);
    points = `${head}${ko}-${oya}点`;
    for (let s = 0; s < 4; s++) if (s !== winner) deltas[s] -= (s === dealer ? oya : ko) + 100 * honba;
  }
  deltas[winner] = -deltas.reduce((a, b) => a + b, 0) + 1000 * kyotaku;
  return { points, deltas, total: deltas[winner], limit };
}
