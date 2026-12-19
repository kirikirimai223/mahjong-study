// 振り返りの「表示：NAGA風」で使う計算：上の得点ボード（残り枚数）、NAGAの一言、終局の見込みのグラフ、期待順位
import type { ReplayFrame, ReplaySeat } from '../core/replay';
import { ACTION_NAME, bestOf, decisionBad, mjaiTile, type NagaCall, type NagaDecision, type NagaOutlook } from './naga';

/** 相対の席（0 自家・1 下家・2 対面・3 上家）の色。NAGAの画面と同じ */
export const SEAT_COLORS = ['#ffffff', '#34d3c3', '#f47ad3', '#ffb03a'];
export const REL_NAME = ['自家', '下家', '対面', '上家'];
/** 終局の見込みの並び（NAGAの end_type と同じ）と色 */
export const END_KINDS = [
  { label: '和了', color: '#7bd88f' },
  { label: '放銃', color: '#ff6b7d' },
  { label: '横移動', color: '#ffe16b' },
  { label: '流局', color: '#8a93ad' },
];
/** 順位の見込みの色（1位から） */
export const RANK_COLORS = ['#ffffff', '#d6b3ff', '#a36be0', '#6d38b0'];

export const KAN_NAME: Record<string, string> = { ankan: '暗槓', kakan: '加槓' };
/** 槓の評価（skip・ankan・kakan）から、手牌の右に出す棒（暗槓・加槓）。槓できない局面は無し */
export const kanBars = (kan: Record<string, number> | null | undefined) =>
  Object.entries(kan ?? {}).filter(([k]) => k in KAN_NAME).map(([key, p]) => ({ key, p }));

/** その局面で、打牌する家の槓の評価を出すか：槓の直前の局面か、槓をせずに切った局面だけ（槓をした後の打牌には出さない） */
export const kanToShow = (d: Pick<NagaDecision, 'kan' | 'realKan'> | undefined, type: number, kanStep: boolean) =>
  kanStep || !d?.realKan || d.realKan === 'skip' ? d?.kan?.[type] ?? null : null;

/** 打牌の直前の、山に残っているツモの枚数（4人打ち・王牌14枚。最初は70）。チー・ポンの後の打牌はツモが無く、暗槓・加槓は嶺上のぶん1枚減る */
export function wallLeft(seats: ReplaySeat[]): number {
  let draws = 0;
  for (const s of seats) {
    draws += s.river.length + (s.drawn !== undefined ? 1 : 0);
    for (const m of s.melds) {
      if (m.kind === 'chi' || m.kind === 'pon') draws -= 1;
      if (m.kind === 'ankan' || m.kind === 'kakan') draws += 1;
    }
  }
  return Math.max(0, 70 - draws);
}

/** 順位の見込み（1位〜4位の確率）→ 期待順位 */
export const expectedRank = (rank: number[]) => rank.reduce((a, p, r) => a + p * (r + 1), 0) / Math.max(1e-9, rank.reduce((a, p) => a + p, 0));

/** 局面ごとの、その家の終局の見込み（グラフ用）。見込みの無い局面は直前の局面の値を使い、最初から無ければ null */
export function outlookSeries(frames: Pick<ReplayFrame, 'seat' | 'discardIndex' | 'end'>[], outlookAt: (seat: number, discardIndex: number) => NagaOutlook | undefined, seat: number): (number[] | null)[] {
  let last: number[] | null = null;
  return frames.map((f) => {
    const o = f.end ? undefined : outlookAt(f.seat, f.discardIndex);
    if (o?.end?.[seat]) last = o.end[seat];
    return last;
  });
}

/** NAGAの一言の中身。pre・tile・text の順に出す。tile は牌（Mjai の牌名）、tone は色（ok：一致・ng：違う・bad：悪手・info：説明） */
export type Bubble = { pre?: string; tile?: string; text: string; tone: 'ok' | 'ng' | 'bad' | 'info' };

const pct = (p: number) => `${Math.round(p * 100)}%`;
const same = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.replace(/r$/, '') === b.replace(/r$/, '');
const tileName = (p: string) => {
  const t = mjaiTile(p);
  if (t == null) return p;
  if (t >= 41) return '東南西北白發中'[t - 41];
  const n = t >= 51 ? 5 : t % 10;
  return `${n}${'萬筒索'[(t >= 51 ? t - 51 : Math.floor(t / 10) - 1)]}`;
};

/**
 * その局面での、選んだAI（タイプ）の一言。槓の判断が違えば槓、打牌の判断があれば一致・違い、無ければ鳴きの判断。どれも無ければ出さない
 */
export function bubbleOf({ frame, decision, calls, type, typeName, callerName }: {
  frame: ReplayFrame & { kanStep?: string }; decision: NagaDecision | undefined; calls: NagaCall[]; type: number; typeName: string;
  callerName: (seat: number) => string;
}): Bubble | null {
  if (frame.end) return null;
  if (frame.kanStep) {
    const k = decision?.kan?.[type];
    const best = bestOf(k);
    if (!k || !best) return null;
    const real = decision!.realKan ?? 'skip';
    const word = (a: string) => (a === 'skip' ? '槓をしない' : ACTION_NAME[a] ?? a);
    return best === real ? { text: `${typeName}も${word(best)}を選びます（${pct(k[best] ?? 0)}）。`, tone: 'ok' } : { text: `${typeName}なら${word(best)}（${pct(k[best] ?? 0)}）。実際の${word(real)}は${pct(k[real] ?? 0)}です。`, tone: 'ng' };
  }
  // 槓をせずに切ったが、AIは槓をする
  const k = decision?.kan?.[type];
  const kanBest = bestOf(k);
  if (k && kanBest && kanBest !== 'skip' && (decision!.realKan ?? 'skip') === 'skip') {
    const p = decision!.pred[type];
    return { text: `${typeName}なら${ACTION_NAME[kanBest] ?? kanBest}（${pct(k[kanBest] ?? 0)}）。槓をしないなら${p ? `${tileName(p)}を切ります` : '切る牌の評価はありません'}。`, tone: 'ng' };
  }
  const pred = decision?.pred[type];
  if (decision && pred) {
    const realP = decision.realP[type] ?? 0;
    const r = decision.riichi[type];
    // 立直の判断が違うとき（打牌は同じでも）
    if (r != null && (r >= 0.5) !== !!decision.realRiichi) {
      return { tile: pred, text: decision.realRiichi ? `${typeName}ならダマにします（立直 ${pct(r)}）。` : `${typeName}なら立直します（${pct(r)}）。`, tone: 'ng' };
    }
    if (same(pred, decision.real)) {
      const text = realP >= 0.9 ? `ナイスです！ ${typeName}もこれ一択です。` : realP >= 0.5 ? `いい選択です。${typeName}も同じ考えです。` : `悩ましいところですが、${typeName}も同じ判断です。`;
      return { tile: decision.real, text, tone: 'ok' };
    }
    const bad = decisionBad(decision, type);
    const loss = decision.loss?.[type];
    const lossText = loss && loss.pt >= 0.05 ? `（−${loss.pt.toFixed(1)}）` : '';
    const best = decision.top[type][0]?.p ?? null;
    return {
      tile: pred,
      text: `${typeName}なら${tileName(pred)}${best != null ? `（${pct(best)}）` : ''}。実際の${tileName(decision.real)}は${pct(realP)}${bad ? `で、悪手です${lossText}` : 'です'}。`,
      tone: bad ? 'bad' : 'ng',
    };
  }
  // 鳴きの判断（違ったものを先に）
  const withBest = calls.map((c) => ({ c, best: bestOf(c.opts[type]) })).filter((x) => x.best);
  const pickCall = withBest.find((x) => x.best !== x.c.real) ?? withBest[0];
  if (pickCall) {
    const { c, best } = pickCall;
    const word = (a: string) => ACTION_NAME[a] ?? a;
    const p = c.opts[type]?.[best!] ?? 0;
    return best === c.real
      ? { tile: c.tile, text: `${callerName(c.seat)}は${word(best!)}。${typeName}も${word(best!)}です（${pct(p)}）。`, tone: 'ok' }
      : { tile: c.tile, text: `${callerName(c.seat)}は${word(c.real)}でした。${typeName}なら${word(best!)}（${pct(p)}）です。`, tone: 'ng' };
  }
  return null;
}
