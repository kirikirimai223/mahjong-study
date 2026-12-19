// Miai（riichi.miai.moe）の解析画面から書き出したファイル（JSON）を読む。
// 書き出したファイルには牌譜（events）が入っていない：
//   names     … 4人の名前
//   seat      … 解析した人の席
//   summary   … 判断の数・一致・悪手の数
//   decisions … 判断ごとの評価。at は Miai の牌譜の出来事の番号、kyoku は「E1-0」（場・局・本場）、
//               options は選択肢（event・p・ev（期待値 pt））、played は実際に選んだもの（分からなければ null）
// そこで、半荘の局の牌譜（天鳳形式）から Mjai の出来事を作り直し、判断の at をその出来事に合わせてから、
// URL から取り込むときと同じ方法（extractMiai）で局ごとの判断にする
import { extractMiai, type MiaiResult, type MiaiReview } from './miai';
import { plain, type Action } from './gokujan';
import { attachSummaryToRounds, tileToMjai, type AttachStep, type NagaSummary } from './naga';
import { checkEpsilon, type EpsilonDoc } from './epsilon';
import { parseTenhou, timeline } from '../core/tenhou';
import type { Tile } from '../core/types';

/**
 * 放銃率：ほかの家ごと（下家 next・対面 opposite・上家 previous）の合計と、打点6段階ごとの合計（0〜1）。
 * 新しい書き出しには、家ごとの打点6段階（by_seat_points。Miai の生の値）もある
 */
type SeatKey = 'next' | 'opposite' | 'previous';
type DealIn = { total?: number; next?: number; opposite?: number; previous?: number; by_points?: Record<string, number>; by_seat_points?: Partial<Record<SeatKey, Record<string, number>>> };
/** classes：Miai の局結果32分類の確率（0〜1。先頭18個が和了率のリーチ・ダマ・副露×打点6段階） */
type FileOption = { event: Action; p: number; ev?: number | null; classes?: number[] | null };
/** tiles_deal_in：判断の時点の手牌の牌ごとの放銃率 */
type FileDecision = { at: number; kyoku: string; played: number | null; matched?: boolean | null; bad?: boolean | null; options: FileOption[]; tiles_deal_in?: Record<string, DealIn> | null };
export type MiaiFile = { names: string[]; seat: number; bot?: string; mode?: string; summary?: { decisions?: number; matched?: number; bad?: number }; decisions: FileDecision[] };

const POINTS = ['1000', '2000', '4000', '8000', '12000', '18000'];
const toUnits = (v: number) => Math.round(v * 10000);
/**
 * 牌の放銃率を、URLの解析結果と同じ形（家ごと×打点6段階、1万分率。下家・対面・上家の順）にする。
 * 家ごとの打点（by_seat_points）があればそのまま。前の書き出しには家ごとの合計と打点ごとの合計しか無いので、
 * どの家も打点の割合は同じとみなして分ける（家ごとの合計と、打点ごとの合計はファイルと同じになる）
 */
export function dealInSeats(d: DealIn): number[][] {
  const bs = d.by_seat_points;
  if (bs) return (['next', 'opposite', 'previous'] as const).map((k) => POINTS.map((x) => toUnits(bs[k]?.[x] ?? 0)));
  const pts = POINTS.map((k) => d.by_points?.[k] ?? 0);
  const all = pts.reduce((a, b) => a + b, 0);
  return [d.next, d.opposite, d.previous].map((v) => pts.map((x) => (all > 0 ? toUnits(((v ?? 0) * x) / all) : 0)));
}

/** 書き出したファイル（牌譜の無いもの）か */
export function isMiaiFile(v: unknown): v is MiaiFile {
  const d = v as MiaiFile;
  return !!d && Array.isArray(d.names) && typeof d.seat === 'number' && Array.isArray(d.decisions)
    && !('events' in d) && d.decisions.every((x) => typeof x?.at === 'number' && typeof x.kyoku === 'string' && Array.isArray(x.options));
}

/** 牌譜まで入った Miai の解析結果（/api/reviews/<id> の中身や、それを包んだもの）か */
export function miaiReviewOf(v: unknown): MiaiReview | null {
  const o = v as { review?: unknown };
  const r = (o && typeof o === 'object' && o.review ? o.review : v) as MiaiReview;
  return r && Array.isArray(r.names) && Array.isArray(r.events) && Array.isArray(r.decisions) && Array.isArray(r.results) ? r : null;
}

/** 「E1-0」→ 局の番号（東1=0 … 南4=7）と本場 */
export function kyokuOfLabel(s: string): { kyoku: number; honba: number } | null {
  const m = /^([ESWN])(\d)-(\d+)$/.exec(s);
  return m ? { kyoku: 'ESWN'.indexOf(m[1]) * 4 + Number(m[2]) - 1, honba: Number(m[3]) } : null;
}
const labelOf = (kyoku: number, honba: number) => `${'ESWN'[Math.floor(kyoku / 4)]}${(kyoku % 4) + 1}-${honba}`;

type Ev = Action & Record<string, unknown>;
/** 赤五は Mjai の 5mr などにする */
const mj = (t: Tile): string => (t >= 51 && t <= 53 ? `5${'mps'[t - 51]}r` : tileToMjai(t));

/**
 * 1局の牌譜（天鳳形式。1局分）から、Miai と同じ並びの Mjai の出来事（start_kyoku から end_kyoku まで）を作る。
 * 立直は reach → dahai → reach_accepted、暗槓の新ドラはすぐ、明槓（大明槓・加槓）の新ドラは次の打牌の後
 */
export function roundEvents(tenhouJson: unknown): Ev[] {
  const log = parseTenhou(JSON.stringify(tenhouJson));
  const s = log.setup;
  const evs: Ev[] = [{
    type: 'start_kyoku', bakaze: 'ESWN'[Math.floor(s.kyoku / 4)], kyoku: (s.kyoku % 4) + 1, honba: s.honba, kyotaku: s.kyotaku,
    oya: s.kyoku % 4, dora_marker: mj(s.doraIndicators[0]), scores: s.scores, tehais: log.seats.map((x) => x.haipai.map(mj)),
  }];
  let dora = 1;
  const nextDora = () => { if (dora < s.doraIndicators.length) evs.push({ type: 'dora', dora_marker: mj(s.doraIndicators[dora++]) }); };
  let laterDora = 0; // 明槓の新ドラ（次の打牌の後にめくる）
  const tl = timeline(log);
  const ron = log.result.kind === 'agari' && log.result.winner !== log.result.from;
  tl.forEach((t, i) => {
    const actor = t.seat;
    if (t.type === 'take') {
      const e = t.entry;
      if (e.kind === 'draw') evs.push({ type: 'tsumo', actor, pai: mj(e.tile) });
      else {
        evs.push({ type: e.kind, actor, target: e.from, pai: mj(e.called), consumed: e.own.map(mj) });
        if (e.kind === 'daiminkan') laterDora++;
      }
      return;
    }
    const d = t.entry;
    if (d.kind === 'ankan') { evs.push({ type: 'ankan', actor, consumed: d.tiles.map(mj) }); nextDora(); return; }
    if (d.kind === 'kakan') { evs.push({ type: 'kakan', actor, pai: mj(d.added), consumed: [d.called, ...d.own].map(mj) }); laterDora++; return; }
    if (d.kind !== 'discard') return;
    if (d.riichi) evs.push({ type: 'reach', actor });
    evs.push({ type: 'dahai', actor, pai: mj(t.tile ?? d.tile), tsumogiri: d.tsumogiri });
    const last = i === tl.length - 1;
    if (d.riichi && !(last && ron)) evs.push({ type: 'reach_accepted', actor });
    for (; laterDora > 0; laterDora--) nextDora();
  });
  const raw = log.result.raw;
  if (log.result.kind === 'agari') {
    // 和了は ['和了', 点の動き, [和了した家, 放銃した家, …], …] の組が続く（ダブロンなら2組）
    for (let i = 2; i < raw.length; i += 2) {
      const w = raw[i] as number[];
      if (!Array.isArray(w)) continue;
      // 和了牌：ツモならその家の最後のツモ、ロンなら放銃した家の最後の打牌（搶槓なら加槓の牌）
      const src = [...evs].reverse().find((e) => e.actor === w[1] && (w[0] === w[1] ? e.type === 'tsumo' : e.type === 'dahai' || e.type === 'kakan'));
      evs.push({ type: 'hora', actor: w[0], target: w[1], pai: src?.pai });
    }
  } else evs.push({ type: 'ryukyoku' });
  evs.push({ type: 'end_kyoku' });
  return evs;
}

const OWN = new Set(['dahai', 'reach', 'ankan', 'kakan', 'ryukyoku']);
/** 自分の手番の判断か（打牌・立直・槓・ツモ和了・九種九牌）。そうでなければ、ほかの家の打牌への判断（鳴き・ロン） */
const ownTurn = (d: FileDecision, seat: number) => d.options.some((o) => OWN.has(o.event.type) || (o.event.type === 'hora' && o.event.target === seat));
/** ほかの家の打牌への判断で、対象の牌 */
const callTile = (d: FileDecision) => d.options.find((o) => o.event.pai)?.event.pai;

/** evs[j] がその判断をした時点の出来事として合っているか（実際に選んだものが、その後の出来事と同じかも見る） */
function fits(evs: Ev[], j: number, d: FileDecision, seat: number): boolean {
  const e = evs[j];
  if (!e) return false;
  const next = (pred: (x: Ev) => boolean) => evs.slice(j + 1).find(pred);
  const played = d.played == null ? null : d.options[d.played]?.event;
  if (ownTurn(d, seat)) {
    if (e.actor !== seat || !['tsumo', 'chi', 'pon', 'reach'].includes(e.type)) return false;
    if (!played) return true;
    const act = next((x) => x.actor === seat && ['dahai', 'reach', 'ankan', 'kakan', 'hora'].includes(x.type) || x.type === 'ryukyoku');
    if (!act || act.type !== played.type) return false;
    return played.type !== 'dahai' || plain(act.pai ?? '') === plain(played.pai ?? '');
  }
  if (e.actor === seat || (e.type !== 'dahai' && e.type !== 'kakan')) return false;
  const tile = callTile(d);
  if (tile && plain(e.pai ?? '') !== plain(tile)) return false;
  if (!played) return true;
  const n = evs[j + 1];
  const called = n && n.actor === seat && ['chi', 'pon', 'daiminkan', 'hora'].includes(n.type) ? n.type : 'none';
  return called === played.type;
}

/**
 * 1局分の判断の at を、作り直した出来事の番号に合わせる。
 * 局の最初の判断が合う位置をすべて試し、そこからのずれ（±3まで）で、いちばん多くの判断が合うものを選ぶ。
 * 戻り値：判断ごとの出来事の番号（合わなければ null）
 */
export function alignDecisions(evs: Ev[], ds: FileDecision[], seat: number): (number | null)[] {
  if (!ds.length) return [];
  let best: (number | null)[] = ds.map(() => null);
  let bestN = 0;
  for (let j0 = 0; j0 < evs.length; j0++) {
    if (!fits(evs, j0, ds[0], seat)) continue;
    let shift = ds[0].at - j0;
    let last = j0;
    const out: (number | null)[] = [j0];
    let n = 1;
    for (const d of ds.slice(1)) {
      const want = d.at - shift;
      const j = [0, -1, 1, -2, 2, -3, 3].map((x) => want + x).find((x) => x > last && fits(evs, x, d, seat));
      if (j == null) { out.push(null); continue; }
      out.push(j); n++; last = j; shift = d.at - j;
    }
    if (n > bestN) { bestN = n; best = out; }
    if (n === ds.length) break;
  }
  return best;
}

/** ファイルの中身から作る、取り込み直したときに同じものと分かる名前 */
function fileId(f: MiaiFile): string {
  const s = JSON.stringify([f.names, f.seat, f.decisions.map((d) => [d.at, d.played])]);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return `file-${h.toString(16).padStart(8, '0')}`;
}

/** 照らし合わせの結果。aligned：牌譜と合った判断の数、total：照らし合わせた判断の数（局ごと） */
export type MiaiFileFit = { label: string; aligned: number; total: number };

/**
 * 書き出したファイルと、半荘の局の牌譜（天鳳形式。1局ずつ）から、局ごとの判断（NAGAと同じ形）を作る。
 * 牌譜が無い局・判断が牌譜と合わない局は入れない（fit で分かる）
 */
export function miaiFileSummary(f: MiaiFile, rounds: unknown[]): { summary: NagaSummary; fit: MiaiFileFit[] } {
  const byLabel = new Map<string, Ev[]>();
  for (const j of rounds) {
    try {
      const evs = roundEvents(j);
      const st = evs[0] as unknown as { bakaze: string; kyoku: number; honba: number };
      byLabel.set(labelOf('ESWN'.indexOf(st.bakaze) * 4 + st.kyoku - 1, st.honba), evs);
    } catch { /* 読めない牌譜の局は使わない */ }
  }
  const groups = new Map<string, FileDecision[]>();
  for (const d of f.decisions) groups.set(d.kyoku, [...(groups.get(d.kyoku) ?? []), d]);
  const events: Ev[] = [{ type: 'start_game', names: f.names }];
  const decisions: MiaiReview['decisions'] = [];
  const tiles: NonNullable<MiaiReview['tiles']> = [];
  const fit: MiaiFileFit[] = [];
  for (const [label, ds] of groups) {
    const evs = byLabel.get(label);
    // 実際に選んだものが分からない判断（ほかの家の鳴き・ロンで流れたもの）は使わない
    const known = ds.filter((d) => d.played != null && d.options[d.played]);
    if (!evs) { fit.push({ label, aligned: 0, total: known.length }); continue; }
    const at = alignDecisions(evs, known, f.seat);
    const aligned = at.filter((x) => x != null).length;
    fit.push({ label, aligned, total: known.length });
    if (!known.length || aligned / known.length < FILE_FIT_MIN) continue;
    const base = events.length;
    events.push(...evs);
    known.forEach((d, i) => {
      if (at[i] == null) return;
      decisions.push({
        at: base + at[i]!, played: d.played!, matched: d.matched ?? undefined, bad: d.bad ?? undefined,
        options: d.options.map((o) => ({
          event: o.event, p: o.p, reward: o.ev == null ? null : o.ev * 100,
          ...(o.classes && o.classes.length >= 18 ? { classes: o.classes.slice(0, 18).map(toUnits) } : {}),
        })),
      });
      if (d.tiles_deal_in) tiles.push({ at: base + at[i]!, tiles: Object.entries(d.tiles_deal_in).map(([pai, v]) => ({ pai, seats: dealInSeats(v) })) });
    });
  }
  const res: MiaiResult = { id: fileId(f), review: { names: f.names, seat: f.seat, bot_name: f.bot, mode: f.mode, events, results: [], decisions, tiles } };
  return { summary: extractMiai(res), fit };
}

/** これ以上の割合の判断が牌譜と合えば、その局の解析とみなす */
export const FILE_FIT_MIN = 0.9;

/** 照らし合わせの結果を、局の名前（東1局1本場など）で */
export const fitLabel = (label: string) => {
  const k = kyokuOfLabel(label);
  return k ? `${['東', '南', '西', '北'][Math.floor(k.kyoku / 4)]}${(k.kyoku % 4) + 1}局${k.honba ? `${k.honba}本場` : ''}` : label;
};

/**
 * 書き出したファイルの解析結果を、半荘の局（局・本場が同じもの）それぞれに付ける。
 * 局の牌譜を読んで判断を照らし合わせ、合った局だけ付ける。戻り値は attachSummaryToRounds と同じ形
 */
export async function attachMiaiFile(f: MiaiFile, rounds: { id: string; kyoku: number; honba: number }[], onStep?: (s: AttachStep) => void) {
  const { supabase } = await import('./supabase');
  onStep?.({ stage: 'load', msg: '半荘の牌譜を読んでいます' });
  const js = rounds.length ? await supabase.from('study_rounds').select('id, tenhou_json').in('id', rounds.map((x) => x.id)) : { data: [], error: null };
  if (js.error) throw js.error;
  const { summary, fit } = miaiFileSummary(f, (js.data ?? []).map((x) => x.tenhou_json as unknown).filter((x) => x != null));
  const has = new Set(rounds.map((r) => labelOf(r.kyoku, r.honba)));
  const n = await attachSummaryToRounds('other', summary, summary.reportId, rounds, onStep);
  const unmatched = fit.filter((x) => !has.has(x.label)).map((x) => fitLabel(x.label));
  const misfit = fit.filter((x) => has.has(x.label) && x.total > 0 && x.aligned / x.total < FILE_FIT_MIN).map((x) => fitLabel(x.label));
  return { ...n, unmatched: [...n.unmatched, ...unmatched], misfit: [...n.misfit, ...misfit] };
}

/** 選んだ解析結果のファイル：epsilon の結果、Miai の解析結果（牌譜まで入ったもの）、Miai から書き出したファイル（牌譜なし） */
export type AnalysisFile =
  | { kind: 'epsilon'; doc: EpsilonDoc }
  | { kind: 'miai'; res: MiaiResult }
  | { kind: 'miai-file'; file: MiaiFile };

/** 解析結果のファイルを読み、どれのファイルか見分ける（gzip でも、展開した JSON でもよい） */
export async function readAnalysisFile(file: Blob): Promise<AnalysisFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let text: string;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    text = await new Response(stream).text();
  } else text = new TextDecoder().decode(bytes);
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new Error('ファイルを読めませんでした（epsilon・Miaiの解析結果のファイルではありません）'); }
  if (isMiaiFile(v)) {
    if (!v.decisions.length) throw new Error('Miaiのファイルに判断が入っていません');
    return { kind: 'miai-file', file: v };
  }
  const review = miaiReviewOf(v);
  if (review) {
    const id = (v as { id?: unknown }).id;
    return { kind: 'miai', res: { id: typeof id === 'string' && id ? id : fileId({ names: review.names, seat: review.seat, decisions: review.decisions.map((d) => ({ ...d, kyoku: '' })) }), review } };
  }
  return { kind: 'epsilon', doc: checkEpsilon(v) };
}

/** 牌譜の入っていない、Miai から書き出したファイルを、新しい半荘として取り込もうとしたとき */
export const MIAI_FILE_NO_PAIFU = 'Miaiから書き出したファイルには牌譜が入っていません。先に牌譜を取り込んで（MiaiのURLを貼るなど）から、その半荘の「AI解析を取り込む」でこのファイルを選んでください';
