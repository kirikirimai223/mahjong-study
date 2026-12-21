// 何切る問題集：グループの AI 解析の「悪手」から問題を作る。NAGAの損失の見積もりがあれば損失悪手、無ければ実際の打牌を AI が選ぶ割合が BAD_P（Miai は MIAI_BAD_P）未満
import { parseTenhou } from '../core/tenhou';
import { replayFrames } from '../core/replay';
import type { Tile } from '../core/types';
import { discardBad, tileToMjai, type NagaDecision } from './naga';
import type { StatInput } from './playerStats';

export type QuizQuestion = {
  key: string;            // 'roundId:席-打牌の番号'
  roundId: string;
  positionKey: string;    // '席-打牌の番号'（振り返りの ?p= と同じ）
  seat: number;
  name: string;
  kyoku: number; honba: number;
  turn: number;           // 何打目（1から）
  hand: Tile[];           // ツモ牌を除いた手牌（並べ替え済み）
  drawn?: Tile;
  dora: Tile[];
  type: string;           // AI の名前
  best: string;           // AI の1番手（Mjai の牌名、赤は普通の五）
  real: string;           // 実際に切った牌
  realP: number;
  ranking: { tile: string; p: number }[];   // 評価の高い順
};

const kind = (p: string) => p.replace(/r$/, '');

/** 打牌の評価の並び（dist があればそれ、なければ候補） */
function rankingOf(d: NagaDecision, ti: number) {
  const dist = d.dist?.[ti];
  const list = dist ? Object.entries(dist).map(([tile, p]) => ({ tile, p })) : (d.top[ti] ?? []).map((c) => ({ tile: kind(c.tile), p: c.p }));
  return list.sort((a, b) => b.p - a.p);
}

export function buildQuestions(inputs: StatInput[]): QuizQuestion[] {
  const out: QuizQuestion[] = [];
  for (const x of inputs) {
    const ai = x.ai[0];
    if (!ai) continue;
    let frames;
    let log;
    try { log = parseTenhou(JSON.stringify(x.json)); frames = replayFrames(log); } catch { continue; }
    for (const d of ai.kyoku.decisions) {
      const p = d.realP[0];
      const best = d.pred[0];
      if (p == null || best == null || !discardBad(d, 0, ai.types[0])) continue;
      // 立直の判断だけが違う局面（打牌は同じ）は何切るにしない
      const f = frames.find((fr) => fr.seat === d.seat && fr.discardIndex === d.discardIndex);
      if (!f) continue;
      const s = f.seats[d.seat];
      const all = [...s.hand, ...(s.drawn != null ? [s.drawn] : [])].map(tileToMjai);
      if (!all.includes(kind(best))) continue;
      out.push({
        key: `${x.roundId}:${d.seat}-${d.discardIndex}`, roundId: x.roundId, positionKey: `${d.seat}-${d.discardIndex}`,
        seat: d.seat, name: log.meta.names[d.seat] ?? '', kyoku: log.setup.kyoku, honba: log.setup.honba, turn: d.discardIndex + 1,
        hand: s.hand, drawn: s.drawn, dora: log.setup.doraIndicators, type: ai.types[0] ?? 'AI',
        best: kind(best), real: kind(d.real), realP: p, ranking: rankingOf(d, 0),
      });
    }
  }
  return out;
}

/** 牌を答えたときの判定（赤五は普通の五として比べる） */
export const isCorrect = (q: QuizQuestion, picked: Tile) => tileToMjai(picked) === q.best;

/** 出す順：まだ解いていない問題・あとで解く問題を先に、同じなら新しい局から。seed で並びを少し混ぜる */
export function orderQuestions(qs: QuizQuestion[], answered: Map<string, { correct: boolean | null; later: boolean }>, seed = 1) {
  const rank = (q: QuizQuestion) => { const a = answered.get(q.key); return !a ? 0 : a.later ? 1 : a.correct ? 3 : 2; };
  const h = (s: string) => { let v = seed; for (const c of s) v = (v * 31 + c.charCodeAt(0)) >>> 0; return v; };
  return [...qs].sort((a, b) => rank(a) - rank(b) || h(a.key) - h(b.key));
}
