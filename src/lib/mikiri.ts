// Miai の推論エンジン Mikiri（https://github.com/nanomena/mikiri、MIT）の結果を、jandemy の解析の形にする。
// エンジンは1人の席から見た Mjai の出来事を1つずつ受け取り、その席の判断のところで選択肢（top_k）を返す。
//   top_k[].prob    … 選ぶ確率（方策）
//   top_k[].outcome … その選択肢を選んだときの局の結果32分類の確率（先頭18個が和了率：リーチ・ダマ・副露 × 打点6段階）
//   value_probs     … 最終的な順位点（報酬）の分布（64段階、-6〜9）。temperature と合わせて選択肢ごとの期待値にする
//   tile_danger     … 牌（37種）× ほかの家（下家・対面・上家）× 7分類（放銃しない・打点6段階）の確率
// Miai の解析画面（riichi.miai.moe）の /api/reviews と同じ形（MiaiReview）にしてから extractMiai で局ごとの判断にするので、
// 振り返りの「Miai風」の表示（期待値・和了率・放銃率）がそのまま使える
import { extractMiai, miaiTypeName, type MiaiReview } from './miai';
import { roundEvents } from './miaiFile';
import { plain, type Action } from './gokujan';
import type { NagaSummary } from './naga';

export type MjaiEvent = Action & Record<string, unknown>;
export type StepCandidate = { prob: number; label?: string; mjai: MjaiEvent | null; outcome?: number[] };
/** エンジンの1つの出来事への答え（Mikiri の StepAnalysisResult のうち使うもの） */
export type StepResult = {
  acted: boolean;
  top_k?: StepCandidate[];
  value_probs?: number[];
  temperature?: number;
  tile_danger?: { physical_tiles: number; opponents: number; classes: number; probs: number[] };
};

/**
 * Miai のモデル（bot）。順位点が違う（四麻）。pt：報酬1あたりの pt（Mikiri の mikiri_bot_scoring_v2 と同じ値）
 * A：+45/0/−15/−30、B：+45/+15/−15/−45、C：+30/+15/0/−45（ラス回避）
 */
export const MIAI_BOTS = {
  A: { pt: 40 / 3, mode: '', label: 'Miai A（トップ重視）' },
  B: { pt: 95 / 6, mode: '', label: 'Miai B（順位点）' },
  C: { pt: 40 / 3, mode: 'avoid_fourth', label: 'Miai C（ラス回避）' },
} as const;
export type MiaiBot = keyof typeof MIAI_BOTS;

/** 解析するモデルの選択を切り替える（選んだ分は A・B・C の順に並べる） */
export const toggleBot = (xs: MiaiBot[], b: MiaiBot): MiaiBot[] =>
  xs.includes(b) ? xs.filter((x) => x !== b) : (Object.keys(MIAI_BOTS) as MiaiBot[]).filter((x) => x === b || xs.includes(x));

/** jandemy の中で解析した Miai の名前（Miai のサイトで解析したものと分けて並べる） */
export const localTypeName = (bot: MiaiBot) => `${miaiTypeName(`Miai ${bot}`, MIAI_BOTS[bot].mode)}・jandemy`;

const VALUE_MIN = -6;
const VALUE_MAX = 9;
const TILE_ORDER = ['m', 'p', 's'].flatMap((s) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${n}${s}`)).concat(['E', 'S', 'W', 'N', 'P', 'F', 'C']);
const RED_ROW: Record<string, number> = { '5mr': 34, '5pr': 35, '5sr': 36 };
/** 牌（Mjai の名前）→ tile_danger の行（0〜33 は普通の牌、34〜36 は赤五） */
export const dangerRow = (pai: string) => RED_ROW[pai] ?? TILE_ORDER.indexOf(plain(pai));

/** 天鳳形式の牌譜（1局ずつ）から、東風戦か（南場の局があれば半荘。ルールの表記に「東」があり「南」が無ければ東風） */
export function eastOnlyOf(rounds: unknown[]): boolean {
  const js = rounds as { rule?: { disp?: string }; log?: unknown[][] }[];
  if (js.some((j) => ((j?.log?.[0]?.[0] as number[] | undefined)?.[0] ?? 0) >= 4)) return false;
  const disp = js[0]?.rule?.disp ?? '';
  return disp.includes('東') && !disp.includes('南');
}

/** 三人麻雀の牌譜か（playerStats と同じ見分け方） */
export function isSanma(json: unknown): boolean {
  const j = json as { rule?: { disp?: string }; name?: string[] } | null;
  const names = j?.name ?? [];
  return (j?.rule?.disp ?? '').includes('三') || names.filter((x) => x && x.trim()).length === 3 || (names.length === 4 && !names[3]);
}

/** 席から見えない情報（ほかの家の配牌・ツモ）を ? にする（エンジンはどのみち使わない） */
export function maskEvents(evs: MjaiEvent[], seat: number): MjaiEvent[] {
  return evs.map((e) => {
    if (e.type === 'start_kyoku') return { ...e, tehais: (e.tehais as string[][]).map((h, i) => (i === seat ? h : h.map(() => '?'))) };
    if (e.type === 'tsumo' && e.actor !== seat) return { ...e, pai: '?' };
    return e;
  });
}

/** 局の牌譜（天鳳形式）から、その席に送る出来事（start_kyoku 〜 end_kyoku） */
export const seatRoundEvents = (tenhouJson: unknown, seat: number) => maskEvents(roundEvents(tenhouJson) as MjaiEvent[], seat);

/**
 * 局を k 個の組に分ける（局どうしは独立しているので、別々のエンジンで同時に解析できる）。
 * 重さ（判断の数）の大きい局から、いちばん軽い組へ入れていく。戻り値は組ごとの局の番号（局の順）
 */
export function splitRounds(weights: number[], k: number): number[][] {
  const n = Math.max(1, Math.min(k, weights.length));
  const groups: number[][] = Array.from({ length: n }, () => []);
  const load = new Array(n).fill(0);
  const order = weights.map((_, i) => i).sort((a, b) => weights[b] - weights[a] || a - b);
  for (const i of order) {
    let g = 0;
    for (let j = 1; j < n; j++) if (load[j] < load[g]) g = j;
    groups[g].push(i);
    load[g] += weights[i];
  }
  return groups.map((g) => g.sort((a, b) => a - b)).filter((g) => g.length);
}

/** その出来事でエンジンの結果に詳しい評価（outcome）を付けるか：自分のツモ・鳴きの後、ほかの家の打牌・加槓 */
export const wantsOutcome = (e: MjaiEvent, seat: number) =>
  (e.actor === seat && ['tsumo', 'chi', 'pon'].includes(e.type)) || (e.actor !== seat && (e.type === 'dahai' || e.type === 'kakan'));

/** 選択肢の期待値（報酬の単位）：V + τ(log π(a) − Σ π log π)（Miai の解析画面と同じ式） */
export function optionValues(r: StepResult): number[] | null {
  const vp = r.value_probs;
  const tau = r.temperature;
  const top = r.top_k ?? [];
  if (!vp?.length || tau == null || !top.length) return null;
  const n = vp.length;
  const v = vp.reduce((s, p, i) => s + p * (VALUE_MIN + ((VALUE_MAX - VALUE_MIN) * i) / (n - 1)), 0);
  const h = -top.reduce((s, c) => s + (c.prob > 0 ? c.prob * Math.log(c.prob) : 0), 0);
  return top.map((c) => (c.prob > 0 ? v + tau * (Math.log(c.prob) + h) : v + tau * (Math.log(1e-9) + h)));
}

type Option = MiaiReview['decisions'][number]['options'][number];
const classesOf = (o?: number[]) => (o && o.length >= 18 ? o.slice(0, 18).map((x) => Math.round(x * 10000)) : undefined);

/** 実際にしたこと：自分の手番なら次の自分の行動、ほかの家の打牌への判断なら次の出来事（鳴き・ロン）か、しなかった（none） */
function actualAt(evs: MjaiEvent[], i: number, seat: number): MjaiEvent | null {
  const e = evs[i];
  if (e.actor === seat && ['tsumo', 'chi', 'pon'].includes(e.type)) {
    for (let j = i + 1; j < evs.length; j++) {
      const x = evs[j];
      if (x.type === 'ryukyoku') return x;
      if (x.actor === seat && ['dahai', 'reach', 'ankan', 'kakan', 'hora'].includes(x.type)) return x;
      if (x.type === 'end_kyoku') return null;
    }
    return null;
  }
  const n = evs[i + 1];
  return n && n.actor === seat && ['chi', 'pon', 'daiminkan', 'hora'].includes(n.type) ? n : { type: 'none' };
}

/** 選択肢のうち、実際にしたことに当たるもの（打牌は赤・ツモ切りまで同じものを先に探し、無ければ牌の種類で） */
function playedIndex(opts: Option[], act: MjaiEvent | null): number {
  if (!act) return -1;
  const same = (o: Option, strict: boolean) => {
    const e = o.event;
    if (e.type !== act.type) return false;
    if (e.type === 'dahai') return strict ? e.pai === act.pai && !!e.tsumogiri === !!act.tsumogiri : plain(e.pai ?? '') === plain(act.pai ?? '');
    if (e.type === 'chi') return plain(e.pai ?? '') === plain(act.pai ?? '') && (e.consumed ?? []).map(plain).sort().join() === ((act.consumed as string[] | undefined) ?? []).map(plain).sort().join();
    return true;
  };
  const i = opts.findIndex((o) => same(o, true));
  return i >= 0 ? i : opts.findIndex((o) => same(o, false));
}

/**
 * 出来事と、出来事ごとのエンジンの結果から、Miai の解析結果（MiaiReview）を作る。
 * 立直は、エンジンでは「立直して打つ牌」（reach_dahai）ごとの選択肢なので、Miai の解析画面と同じく
 * 「立直」1つの選択肢（確率は合計）と、立直の宣言の後の打牌の判断に分ける
 */
export function stepsToReview(evs: MjaiEvent[], steps: (StepResult | null | undefined)[], seat: number, bot: MiaiBot, names: string[]): MiaiReview {
  const pt = MIAI_BOTS[bot].pt;
  const decisions: MiaiReview['decisions'] = [];
  const tiles: NonNullable<MiaiReview['tiles']> = [];
  steps.forEach((r, i) => {
    if (!r?.acted || !r.top_k?.length) return;
    const qs = optionValues(r);
    const reward = (k: number) => (qs ? Math.round(qs[k] * pt * 100) : null);
    const opts: Option[] = [];
    const reach: { k: number; c: StepCandidate }[] = [];
    r.top_k.forEach((c, k) => {
      if (!c.mjai) return;
      if (c.mjai.type === 'reach_dahai') { reach.push({ k, c }); return; }
      opts.push({ event: c.mjai, p: c.prob, reward: reward(k), classes: classesOf(c.outcome) });
    });
    if (reach.length) {
      const p = reach.reduce((s, x) => s + x.c.prob, 0);
      const best = reach.reduce((a, b) => ((qs?.[b.k] ?? 0) > (qs?.[a.k] ?? 0) ? b : a));
      const cls = reach.some((x) => x.c.outcome?.length)
        ? Array.from({ length: 18 }, (_, n) => Math.round(reach.reduce((s, x) => s + (x.c.outcome?.[n] ?? 0) * (p > 0 ? x.c.prob / p : 1 / reach.length), 0) * 10000))
        : undefined;
      opts.push({ event: { type: 'reach', actor: seat }, p, reward: reward(best.k), classes: cls });
    }
    opts.sort((a, b) => b.p - a.p);
    const act = actualAt(evs, i, seat);
    const played = playedIndex(opts, act);
    if (played < 0) return;
    decisions.push({ at: i, played, options: opts });
    // 自分の手番の判断なら、手の牌ごとの放銃率
    const td = r.tile_danger;
    const own = evs[i].actor === seat && ['tsumo', 'chi', 'pon'].includes(evs[i].type);
    if (td && own) {
      const pais = [...new Set(r.top_k.filter((c) => c.mjai?.type === 'dahai' || c.mjai?.type === 'reach_dahai').map((c) => c.mjai!.pai as string))];
      tiles.push({ at: i, tiles: pais.map((pai) => ({ pai, seats: dangerSeats(td, dangerRow(pai)) })) });
    }
    // 立直したなら、宣言の後の打牌の判断（打つ牌ごとの確率を立直の中で割り直す）
    if (act?.type === 'reach' && reach.length) {
      const j = evs.findIndex((x, n) => n > i && x.type === 'reach' && x.actor === seat);
      const p = reach.reduce((s, x) => s + x.c.prob, 0);
      const after: Option[] = reach.map(({ k, c }) => ({ event: { ...c.mjai!, type: 'dahai' }, p: p > 0 ? c.prob / p : 1 / reach.length, reward: reward(k), classes: classesOf(c.outcome) }))
        .sort((a, b) => b.p - a.p);
      const d = evs.slice(j + 1).find((x) => x.type === 'dahai' && x.actor === seat) ?? null;
      const pl = playedIndex(after, d);
      if (j > 0 && pl >= 0) decisions.push({ at: j, played: pl, options: after });
    }
  });
  return { names, seat, bot_name: `Miai ${bot}`, mode: MIAI_BOTS[bot].mode, events: evs, results: [], decisions, tiles };
}

/** tile_danger の1行を、Miai の解析画面と同じ形（ほかの家（下家・対面・上家）× 打点6段階、1万分率）にする */
export function dangerSeats(td: NonNullable<StepResult['tile_danger']>, row: number): number[][] {
  const { opponents: o, classes: c, probs } = td;
  if (row < 0) return Array.from({ length: o }, () => Array(6).fill(0));
  return Array.from({ length: o }, (_, r) => Array.from({ length: c - 1 }, (_, k) => Math.round((probs[(row * o + r) * c + k + 1] ?? 0) * 10000)));
}

/** 解析結果の名前（取り込み直したときに同じものと分かるように：局の打牌の並び・席・モデルから） */
export function localReportId(evs: MjaiEvent[], seat: number, bot: MiaiBot): string {
  const s = JSON.stringify([seat, bot, evs.filter((e) => e.type === 'dahai' || e.type === 'start_kyoku').map((e) => (e.type === 'dahai' ? `${e.actor}${e.pai}` : `${e.bakaze}${e.kyoku}-${e.honba}`))]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return `jd-${h.toString(16).padStart(8, '0')}`;
}

/** 出来事・エンジンの結果から、局ごとの判断（NAGAと同じ形）にする。名前は「Miai C（ラス回避）・jandemy」など */
export function stepsToSummary(evs: MjaiEvent[], steps: (StepResult | null | undefined)[], seat: number, bot: MiaiBot, names: string[]): NagaSummary {
  const review = stepsToReview(evs, steps, seat, bot, names);
  const sum = extractMiai({ id: localReportId(evs, seat, bot), review });
  return { ...sum, types: [localTypeName(bot)] };
}
