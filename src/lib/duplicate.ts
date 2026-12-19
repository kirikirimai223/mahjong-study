// デュプリケート練習：同じ「1局 × 1人の席」をみんなが1打ずつ答え、AI・実際の打牌・ほかの人と見比べる。
// 答えたあとは実際の牌譜どおりに進む。問題は保存済みの牌譜と解析からその場で作り、DB には答えだけを残す
import { replayFrames, type ReplayFrame } from '../core/replay';
import { parseTenhou } from '../core/tenhou';
import { kindOf, type RoundSetup, type Tile } from '../core/types';
import { aiSite, kyokuDifficulty } from './difficulty';
import { shownDoraCount } from './doraShown';
import { isSanma } from './mikiri';
import { mergeNaga, mjaiTile, tileToMjai, type NagaDecision } from './naga';
import { wallLeft } from './nagaLook';
import { kind34, waitsOf, type StatInput } from './playerStats';

export type DupAnswer = { tile: Tile; riichi: boolean };
/** 何打目（0から）→ 答え */
export type DupAnswers = Record<string, DupAnswer>;
/** split：AIの1番手が割れた打牌（勝負所） */
export type DupStep = { frame: ReplayFrame; dora: Tile[]; decision?: NagaDecision; split: boolean };
export type DupProblem = {
  key: string;
  roundId: string; seat: number;
  setup: RoundSetup;
  names: string[];
  steps: DupStep[];
  /** ★の数と勝負所の数。2つ以上のAIにかけた局だけ（振り返りの「難しさ」と同じ） */
  difficulty: { level: number; split: number } | null;
  /** 4人ともNAGAの対局 */
  aiGame: boolean;
  types: string[];
  /** 一致を数えるAI（NAGAがあればその1つめ）と、損失を数えるAI（無ければ -1） */
  base: number; lossType: number; lossUnit: string;
};

/** 答える打牌がこれより少ない局は出さない（すぐ終わった局） */
export const MIN_STEPS = 6;
const kind = (p: string) => p.replace(/r$/, '');
export const handOf = (f: ReplayFrame): Tile[] => { const s = f.seats[f.seat]; return [...s.hand, ...(s.drawn !== undefined ? [s.drawn] : [])]; };

export function buildProblems(inputs: StatInput[]): DupProblem[] {
  const out: DupProblem[] = [];
  for (const x of inputs) {
    if (!x.ai.length || isSanma(x.json)) continue;
    let log; let frames: ReplayFrame[];
    try { log = parseTenhou(JSON.stringify(x.json)); frames = replayFrames(log); } catch { continue; }
    // 古い順に並べる（振り返りと同じ）。極雀はモデル名だけにする
    const list = [...x.ai].reverse().map((a) => ({ ...a, types: a.types.map((t) => t.replace(/^極雀 /, '')) }));
    const ai = mergeNaga(list)!;
    const sites = list.flatMap((a) => a.types.map(() => aiSite(a.reportId)));
    const base = Math.max(0, sites.indexOf('NAGA'));
    const stars = kyokuDifficulty({ ...ai, sites });
    const decisions = new Map(ai.kyoku.decisions.map((d) => [`${d.seat}-${d.discardIndex}`, d]));
    const names = log.meta.names;
    const { setup } = log;
    for (let seat = 0; seat < 4; seat++) {
      if (x.unknownHands.includes(seat)) continue;
      const steps = frames.flatMap((frame, i): DupStep[] => {
        // 立直した後は選べないので出さない
        if (frame.end || frame.seat !== seat || frame.seats[seat].riichi) return [];
        const decision = decisions.get(`${seat}-${frame.discardIndex}`);
        const preds = (decision?.pred ?? []).filter((p): p is string => p != null).map(kind);
        return [{ frame, decision, split: new Set(preds).size > 1, dora: setup.doraIndicators.slice(0, shownDoraCount(frames, i, setup.doraIndicators.length)) }];
      });
      // 基準のAIの評価がある打牌で数える（Miai など、1人分だけ解析した局の、ほかの席は出さない）
      if (steps.filter((s) => s.decision?.pred[base] != null).length < MIN_STEPS) continue;
      const d = stars?.[seat];
      const lossType = ai.types.findIndex((_, ti) => steps.some((s) => s.decision?.lossDist?.[ti]));
      out.push({
        key: `${x.roundId}:${seat}`, roundId: x.roundId, seat, setup, names, steps,
        difficulty: d ? { level: d.level, split: d.split } : null,
        aiGame: names.every((n) => /NAGA/i.test(n)),
        types: ai.types, base, lossType, lossUnit: (ai.kyoku.lossUnit?.[lossType] ?? 'pt').replace(/（.*$/, ''),
      });
    }
  }
  return out;
}

/** 解いている間に卓へ渡す局面：手牌と、実際に切った牌・立直を消す（答えが見えないように） */
export function maskFrame(f: ReplayFrame): ReplayFrame {
  return {
    seat: f.seat, discardIndex: f.discardIndex, tile: -1, tsumogiri: false, riichi: false,
    seats: f.seats.map((s) => ({ ...s, hand: [], drawn: undefined })) as unknown as ReplayFrame['seats'],
  };
}

/** その牌を切って立直できるか（門前・1000点以上・山に4枚以上・切ると聴牌） */
export function canRiichi(p: DupProblem, f: ReplayFrame, tile: Tile): boolean {
  const s = f.seats[f.seat];
  if (s.riichi || s.melds.some((m) => m.kind !== 'ankan') || p.setup.scores[f.seat] < 1000 || wallLeft(f.seats) < 4) return false;
  const c = new Array<number>(34).fill(0);
  for (const t of handOf(f)) c[kind34(t)]++;
  if (!c[kind34(tile)]) return false;
  c[kind34(tile)]--;
  return waitsOf(c).length > 0;
}

/** 最初のまだ答えていない打牌（全部答えていれば steps.length） */
export function nextStep(p: DupProblem, a: DupAnswers): number {
  const i = p.steps.findIndex((s) => !a[s.frame.discardIndex]);
  return i < 0 ? p.steps.length : i;
}

export const sameTile = (mjai: string | null | undefined, tile: Tile) => { const t = mjai ? mjaiTile(mjai) : null; return t != null && kindOf(t) === kindOf(tile); };

/** n：AIの評価がある打牌の数、match：基準のAIの1番手と同じ牌だった数、loss：予測損失の合計（見積もりが無ければ null） */
export type DupScore = { n: number; match: number; loss: number | null; lossN: number };
export function scoreOf(p: DupProblem, a: DupAnswers): DupScore {
  const r: DupScore = { n: 0, match: 0, loss: null, lossN: 0 };
  for (const s of p.steps) {
    const ans = a[s.frame.discardIndex];
    if (!ans) continue;
    const best = s.decision?.pred[p.base];
    if (best != null) { r.n++; if (sameTile(best, ans.tile)) r.match++; }
    const l = p.lossType >= 0 ? s.decision?.lossDist?.[p.lossType]?.[tileToMjai(ans.tile)] : undefined;
    if (l != null) { r.loss = (r.loss ?? 0) + l; r.lossN++; }
  }
  return r;
}

/** 一覧の並び：まだ解いていない局を先に、その中で簡単な局から（★が無い局は後ろ） */
export function orderProblems(ps: DupProblem[], done: Set<string>): DupProblem[] {
  const rank = (p: DupProblem) => (done.has(p.key) ? 100 : 0) + (p.difficulty?.level ?? 9);
  return [...ps].sort((a, b) => rank(a) - rank(b) || (a.difficulty?.split ?? 0) - (b.difficulty?.split ?? 0));
}
