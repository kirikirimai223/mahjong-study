// AI解析の取り込みの段階カード（components/ImportDeck.tsx）の状態と、その進め方

export const DECK_STAGES = ['結果を読む', '半荘と照合', '局に書き込む'] as const;

export type DeckLog = { t: string; m: string; err?: boolean };
export type DeckState = {
  stage: number; // 0〜2 進行中、3 完了
  t0: number; // 今の段階が始まった時刻（performance.now）
  times: number[]; // 終わった段階の所要秒
  progress: number | null; // 0〜1。分からないときは null（バーが流れ続ける）
  logs: DeckLog[];
  error?: string;
};

export const clockText = () => {
  const d = new Date();
  const z = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}.${z(d.getMilliseconds(), 3)}`;
};

/** 新しい取り込みを始めた状態 */
export const deckStart = (msg: string): DeckState => ({ stage: 0, t0: performance.now(), times: [], progress: null, logs: [{ t: clockText(), m: msg }] });

/** 次の段階へ（飛ばした段階は 0 秒で終わったことにする） */
export function deckGo(d: DeckState, stage: number, msg: string, progress: number | null = null): DeckState {
  const now = performance.now();
  const times = [...d.times];
  while (times.length < Math.min(stage, DECK_STAGES.length)) times.push(times.length === d.stage ? (now - d.t0) / 1000 : 0);
  return { ...d, stage, t0: now, times, progress, logs: [...d.logs, { t: clockText(), m: msg }].slice(-2) };
}
export const deckLog = (d: DeckState, msg: string, progress: number | null): DeckState => ({ ...d, progress, logs: [...d.logs, { t: clockText(), m: msg }].slice(-2) });
export const deckFail = (d: DeckState, msg: string): DeckState => ({ ...d, error: msg, logs: [...d.logs, { t: clockText(), m: msg, err: true }].slice(-2) });
