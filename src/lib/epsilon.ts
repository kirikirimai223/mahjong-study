// Epsilon AI レビュアー（epsilon-reviewer。https://github.com/KoutaChan/Epsilon）の解析結果を読む。
// 公式の公開サイトは無く、各自のPCやサーバーで動かすツール。結果は次の2つの形で手に入る：
//   ・共有リンク <サーバー>/?share=<resultId>（Web 版）。中身は <サーバー>/api/shares/<resultId>（アプリからは /api/epsilon?url=… を通す）
//   ・結果のファイル <resultId>.epsilon-reviewer.json.gz（デスクトップ版の保存・Web 版の書き出し）。
//     Google ドライブに置いて「リンクを知っている全員」に共有したものは、そのリンクを貼っても読める（/api/epsilon?drive=… を通す）
// 中身は「解析結果の文書」（epsilon-reviewer/protocol/result.ts、format 7。公開されている重み v760 の版が書く format 6 も読む）：
//   rounds[].start … 局の最初の局面（手牌・点数・ドラ）
//   rounds[].steps … 牌譜のイベント（局面の差分を持つ）と、判断（候補と評価、実際に選んだ候補）が牌譜の順に並ぶ
// 牌譜は局面の差分から Mjai の出来事に直し、Miai と同じ方法で天鳳形式にする
import type { NagaCall, NagaDecision, NagaKyoku, NagaSummary } from './naga';
import { chiKind, plain, round3, type Action } from './gokujan';
import { miaiTenhou, type MiaiReview } from './miai';
import type { TenhouJson } from '../core/tenhou';

// ---- 文書の形（使うところだけ） ----
type RiverTile = { tile: string; tsumogiri?: true; riichi?: true; called?: true };
type Meld = { type: 'CHI' | 'PON' | 'DAIMINKAN' | 'ANKAN' | 'KAKAN'; tiles: string[]; from: number; calledIndex: number; addedIndex: number };
type PlayerState = { score: number; riichi: boolean; hand: string[]; draw: string | null; river: RiverTile[]; melds: Meld[]; nuki: number };
type TableState = { players: PlayerState[]; dora: string[]; honba: number; kyotaku: number; remaining: number; activeSeat: number };
type Splice<T> = [number, number, ...T[]];
type PlayerDelta = { seat: number; score?: number; riichi?: boolean; hand?: Splice<string>; draw?: string | null; river?: Splice<RiverTile>; melds?: Splice<Meld>; nuki?: number };
type StateDelta = { players?: PlayerDelta[]; dora?: Splice<string>; honba?: number; kyotaku?: number; remaining?: number; activeSeat?: number };
type WinDetails = { han?: number; fu?: number; points?: number; yakuman?: number; yaku?: { code: string; han: number; yakuman: number }[]; uraIndicators?: string[] };
type Outcome = { type: 'hora'; actor: number; target: number; winningTile: string; details?: WinDetails } | { type: 'ryukyoku' };
type CandidateRow = [number, number] | [number, number, string[]];
type EventStep = { event: string; actor?: number; delta?: StateDelta; outcome?: Outcome };
// format 6 では、判断も局面の差分を持つことがあり、温度から作れない確率を probabilities に書くことがある
type DecisionStep = { seat: number; cause?: number; resolve?: number; candidates: CandidateRow[]; chosen?: number; delta?: StateDelta; probabilities?: number[] };
type Step = EventStep | DecisionStep;
export type EpsilonRound = { roundIndex: number; honba: number; dealer: number; firstEvent: number; start: TableState; steps: Step[] };
export type EpsilonDoc = {
  format: number;
  resultId: string;
  createdAt?: string;
  model: { modelId?: string; displayName?: string; version?: string };
  record: { names: string[]; finalScores?: number[]; roundCount?: number; source?: string };
  /** あれば、候補の値は最善手との価値の差（損失）。無ければ確率そのもの */
  temperature?: number;
  rounds: EpsilonRound[];
};

/** 読める文書の形式の番号（6：v760 の版、7：今の版） */
export const EPSILON_FORMATS = [6, 7];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** 共有リンク（http(s)://<サーバー>/?share=<resultId>）から、サーバーと id を取り出す */
export function epsilonShare(url: string): { origin: string; id: string } | null {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const id = (u.searchParams.get('share') ?? '').toLowerCase();
  if (!UUID.test(id) || (u.pathname !== '/' && u.pathname !== '')) return null;
  return { origin: u.origin, id };
}

/** Google ドライブのファイルのリンク（…/file/d/<id>/view、open?id=<id>、uc?id=<id>）から、ファイルの id を取り出す */
export function driveFileId(url: string): string | null {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  if (u.hostname !== 'drive.google.com' && u.hostname !== 'docs.google.com' && u.hostname !== 'drive.usercontent.google.com') return null;
  const id = /\/file\/(?:u\/\d+\/)?d\/([\w-]{20,})/.exec(u.pathname)?.[1] ?? u.searchParams.get('id');
  return id && /^[\w-]{20,}$/.test(id) ? id : null;
}

/** 取り込めるepsilonの結果の場所（共有リンクか、ドライブのファイル）か */
export function epsilonSource(url: string): { kind: 'share'; origin: string; id: string } | { kind: 'drive'; id: string } | null {
  const s = epsilonShare(url);
  if (s) return { kind: 'share', ...s };
  const d = driveFileId(url);
  return d ? { kind: 'drive', id: d } : null;
}

// ---- 行動 ID（protocol/result.ts の actionOf と同じ割り当て） ----
type ActionType = 'DAHAI' | 'CHI' | 'PON' | 'DAIMINKAN' | 'ANKAN' | 'KAKAN' | 'RIICHI_DAHAI' | 'TSUMO_AGARI' | 'RON_AGARI' | 'PASS' | 'KYUSHU_KYUHAI' | 'NUKI';
const HONORS = ['E', 'S', 'W', 'N', 'P', 'F', 'C'];
const tileOfType = (t: number) => (t >= 27 ? HONORS[t - 27] : `${(t % 9) + 1}${'mps'[Math.floor(t / 9)]}`);
function discardOf(offset: number): { tile: string; tsumogiri: boolean } {
  if (offset < 34) return { tile: tileOfType(offset), tsumogiri: false };
  if (offset < 68) return { tile: tileOfType(offset - 34), tsumogiri: true };
  if (offset < 71) return { tile: `5${'mps'[offset - 68]}r`, tsumogiri: false };
  return { tile: `5${'mps'[offset - 71]}r`, tsumogiri: true };
}
/** 行動 ID を手の種類と、打牌なら切る牌（赤は r 付き）にする */
export function epsilonAction(id: number): { type: ActionType; tile: string | null; tsumogiri: boolean } {
  if (!Number.isInteger(id) || id < 0 || id > 372) throw new Error(`epsilonの行動の番号が読めません: ${id}`);
  if (id < 74) return { type: 'DAHAI', ...discardOf(id) };
  if (id >= 294 && id < 368) return { type: 'RIICHI_DAHAI', ...discardOf(id - 294) };
  const type: ActionType = id < 155 ? 'CHI' : id < 192 ? 'PON' : id < 226 ? 'DAIMINKAN' : id < 260 ? 'ANKAN' : id < 294 ? 'KAKAN'
    : (['TSUMO_AGARI', 'RON_AGARI', 'PASS', 'KYUSHU_KYUHAI', 'NUKI'] as const)[id - 368];
  return { type, tile: null, tsumogiri: false };
}

/** 候補の評価を確率（0〜1）にする。損失なら exp(-損失/温度) を足して1になるように（epsilonの画面と同じ） */
function probabilities(rows: CandidateRow[], temperature: number | undefined, given?: number[]): number[] {
  if (given && given.length === rows.length) return given;
  const v = rows.map((r) => r[1]);
  if (temperature == null) return v;
  const w = v.map((x) => Math.exp(-x / temperature));
  const sum = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / sum);
}

// ---- 文書の確かめ ----
/** 読み込んだ JSON が、epsilonの解析結果として読めるかを確かめる */
export function checkEpsilon(v: unknown): EpsilonDoc {
  const d = v as EpsilonDoc;
  if (!d || typeof d !== 'object' || !Array.isArray(d.rounds) || !d.record || !Array.isArray(d.record.names)) throw new Error('epsilonの解析結果の形ではありません');
  if (!EPSILON_FORMATS.includes(d.format)) throw new Error(`この版のepsilonの解析結果（形式 ${d.format}）には対応していません。epsilonを新しくして解析し直してください`);
  if (d.record.names.length !== 4) throw new Error('4人打ちの解析結果だけ取り込めます');
  if (!d.rounds.length) throw new Error('解析結果に局がありません');
  return d;
}

// ---- 局面の差分をたどる ----
function splice<T>(arr: T[], s: Splice<T> | undefined): T[] {
  if (!s) return arr;
  const [at, n, ...values] = s;
  const out = arr.slice();
  out.splice(at, n, ...values);
  return out;
}
function apply(t: TableState, d: StateDelta | undefined): TableState {
  if (!d) return t;
  const players = t.players.slice();
  for (const p of d.players ?? []) {
    const o = players[p.seat];
    players[p.seat] = {
      ...o,
      score: p.score ?? o.score,
      riichi: p.riichi ?? o.riichi,
      hand: splice(o.hand, p.hand),
      draw: p.draw !== undefined ? p.draw : o.draw,
      river: splice(o.river, p.river),
      melds: splice(o.melds, p.melds),
      nuki: p.nuki ?? o.nuki,
    };
  }
  return {
    players, dora: splice(t.dora, d.dora), honba: d.honba ?? t.honba, kyotaku: d.kyotaku ?? t.kyotaku,
    remaining: d.remaining ?? t.remaining, activeSeat: d.activeSeat ?? t.activeSeat,
  };
}

const isEvent = (s: Step): s is EventStep => 'event' in s;
const WIND = ['E', 'S', 'W', 'N'];
/** 牌譜のイベント1つ（Mjai の形）。dahai には、その家の何打目かも付ける */
type Ev = Action & {
  bakaze?: string; kyoku?: number; honba?: number; kyotaku?: number; oya?: number; dora_marker?: string;
  scores?: number[]; tehais?: string[][]; names?: string[]; ura_markers?: string[]; aka_flag?: boolean;
  /** dahai：その家の何打目か（0から） */
  index?: number;
  /** hora・ryukyoku：点の移動、和了の内訳、残りのツモの数 */
  deltas?: number[]; details?: WinDetails; remaining?: number;
};

/** 局ごとに、局面の差分から Mjai の出来事を作る。pos は牌譜でのイベントの位置（判断の cause が指す番号） */
function roundEvents(r: EpsilonRound): { pos: number; ev: Ev }[] {
  const out: { pos: number; ev: Ev }[] = [];
  let t = r.start;
  let pos = r.firstEvent;
  const count = [0, 0, 0, 0];
  for (const s of r.steps) {
    if (!isEvent(s)) { t = apply(t, s.delta); continue; }
    const prev = t;
    t = apply(t, s.delta);
    const a = s.actor ?? -1;
    const p = t.players[a];
    const was = prev.players[a];
    const fail = () => new Error(`epsilonの牌譜を読めませんでした（${WIND[Math.floor(r.roundIndex / 4)]}${(r.roundIndex % 4) + 1}局の${s.event}）`);
    const newMeld = () => {
      const m = p?.melds.find((x, i) => JSON.stringify(x) !== JSON.stringify(was.melds[i]));
      if (!m) throw fail();
      return m;
    };
    let ev: Ev | null = null;
    switch (s.event) {
      case 'start_kyoku':
        ev = {
          type: 'start_kyoku', bakaze: WIND[Math.floor(r.roundIndex / 4)], kyoku: (r.roundIndex % 4) + 1, honba: r.honba, kyotaku: t.kyotaku,
          oya: r.dealer, dora_marker: t.dora[0], scores: t.players.map((x) => x.score), tehais: t.players.map((x) => x.hand.slice()),
        };
        break;
      case 'tsumo':
        if (!p?.draw) throw fail();
        ev = { type: 'tsumo', actor: a, pai: p.draw };
        break;
      case 'dahai': {
        const last = p?.river[p.river.length - 1];
        if (!last || p.river.length !== was.river.length + 1) throw fail();
        ev = { type: 'dahai', actor: a, pai: last.tile, tsumogiri: !!last.tsumogiri, index: count[a]++ };
        break;
      }
      case 'chi': case 'pon': case 'daiminkan': {
        const m = newMeld();
        ev = { type: s.event, actor: a, target: m.from, pai: m.tiles[m.calledIndex], consumed: m.tiles.filter((_, i) => i !== m.calledIndex) };
        break;
      }
      case 'ankan':
        ev = { type: 'ankan', actor: a, consumed: newMeld().tiles.slice() };
        break;
      case 'kakan': {
        const m = newMeld();
        ev = { type: 'kakan', actor: a, pai: m.tiles[m.addedIndex], consumed: m.tiles.filter((_, i) => i !== m.addedIndex) };
        break;
      }
      case 'reach': ev = { type: 'reach', actor: a }; break;
      case 'reach_accepted': ev = { type: 'reach_accepted', actor: a }; break;
      case 'dora': ev = { type: 'dora', dora_marker: t.dora[t.dora.length - 1] }; break;
      case 'hora': {
        const o = s.outcome?.type === 'hora' ? s.outcome : null;
        if (!o) throw fail();
        ev = { type: 'hora', actor: o.actor, target: o.target, pai: o.winningTile, ura_markers: o.details?.uraIndicators, details: o.details, deltas: scoreDiff(prev, t) };
        break;
      }
      case 'ryukyoku':
        ev = { type: 'ryukyoku', deltas: scoreDiff(prev, t), remaining: t.remaining };
        break;
      case 'kita': throw new Error('三人打ちの解析結果は取り込めません');
      default: ev = null; // end_kyoku・end_game・none
    }
    if (ev) out.push({ pos, ev });
    pos++;
  }
  return out;
}

const scoreDiff = (a: TableState, b: TableState) => b.players.map((x, i) => x.score - a.players[i].score);

const YAKU: Record<string, string> = {
  MENZEN_TSUMO: '門前清自摸和', RIICHI: '立直', IPPATSU: '一発', CHANKAN: '槍槓', RINSHAN: '嶺上開花', HAITEI: '海底摸月', HOUTEI: '河底撈魚',
  PINFU: '平和', TANYAO: '断幺九', IPEIKOU: '一盃口', YAKUHAI_HAKU: '役牌 白', YAKUHAI_HATSU: '役牌 發', YAKUHAI_CHUN: '役牌 中',
  DOUBLE_RIICHI: '両立直', CHIITOITSU: '七対子', CHANTA: '混全帯幺九', ITTSU: '一気通貫', SANSHOKU: '三色同順', SANSHOKU_DOUKOU: '三色同刻',
  SANKANTSU: '三槓子', TOITOI: '対々和', SANANKOU: '三暗刻', SHOUSANGEN: '小三元', HONROUTOU: '混老頭', RYANPEIKOU: '二盃口',
  JUNCHAN: '純全帯幺九', HONITSU: '混一色', CHINITSU: '清一色', TENHOU: '天和', CHIIHOU: '地和', DAISANGEN: '大三元', SUUANKOU: '四暗刻',
  TSUUIISOU: '字一色', RYUUIISOU: '緑一色', CHINROUTOU: '清老頭', CHUUREN: '九蓮宝燈', KOKUSHI: '国士無双', DAISUUSHII: '大四喜',
  SHOUSUUSHII: '小四喜', SUUKANTSU: '四槓子', DORA: 'ドラ', URADORA: '裏ドラ', AKADORA: '赤ドラ',
  YAKUHAI_SEAT_E: '自風 東', YAKUHAI_SEAT_S: '自風 南', YAKUHAI_SEAT_W: '自風 西', YAKUHAI_SEAT_N: '自風 北',
  YAKUHAI_ROUND_E: '場風 東', YAKUHAI_ROUND_S: '場風 南', YAKUHAI_ROUND_W: '場風 西', YAKUHAI_ROUND_N: '場風 北',
};
/**
 * 和了の点（支払いの合計。本場・供託は含まない）を、天鳳の書き方にする。
 * ロンは「8000点」、親のツモは「4000点∀」、子のツモは「2000-4000点」（子-親）。割り切れない点は合計のまま出す
 */
export function payText(points: number, tsumo: boolean, dealer: boolean): string {
  if (tsumo && dealer && points % 300 === 0) return `${points / 3}点∀`;
  if (tsumo && !dealer) {
    // 親の支払いは子の2倍か、切り上げの分だけ100点少ない
    const ko = Math.ceil(points / 400) * 100;
    const oya = points - ko * 2;
    if (oya === ko * 2 || oya === ko * 2 - 100) return `${ko}-${oya}点`;
  }
  return `${points}点`;
}
/** 和了の内訳を、天鳳の牌譜の書き方（「30符3飜2000点」「立直(1飜)」）にする */
function agariInfo(e: Ev, dealer: number): unknown[] {
  const d = e.details ?? {};
  const han = d.han ?? 0;
  const fu = d.fu ?? 0;
  let text = '';
  if (d.points != null) {
    const limit = d.yakuman ? '役満' : han >= 13 ? '数え役満' : han >= 11 ? '三倍満' : han >= 8 ? '倍満' : han >= 6 ? '跳満'
      : han >= 5 || (han === 4 && fu >= 40) || (han === 3 && fu >= 70) ? '満貫' : '';
    text = `${limit || `${fu}符${han}飜`}${payText(d.points, e.actor === e.target, e.actor === dealer)}`;
  }
  const yaku = (d.yaku ?? []).map((y) => `${YAKU[y.code] ?? y.code}(${y.yakuman ? '役満' : `${y.han}飜`})`);
  return [e.actor, e.target, e.actor, text, ...yaku];
}

/** 文書を、Miai と同じ形（Mjai の出来事と、局ごとの天鳳形式の結果）にする */
export function epsilonReview(doc: EpsilonDoc): MiaiReview {
  const events: Ev[] = [{ type: 'start_game', names: doc.record.names, aka_flag: true }];
  const results: unknown[][] = [];
  for (const r of doc.rounds) {
    const evs = roundEvents(r).map((x) => x.ev);
    events.push(...evs);
    const horas = evs.filter((e) => e.type === 'hora');
    if (horas.length) results.push(['和了', ...horas.flatMap((h) => [h.deltas, agariInfo(h, r.dealer)])]);
    else {
      const ry = evs.find((e) => e.type === 'ryukyoku');
      results.push([ry && (ry.remaining ?? 0) > 0 ? '途中流局' : '流局', ry?.deltas ?? [0, 0, 0, 0]]);
    }
  }
  return { names: doc.record.names, seat: 0, events: events as MiaiReview['events'], results, decisions: [] };
}

/** 文書を、天鳳形式の牌譜（半荘1つ）にする */
export function epsilonTenhou(doc: EpsilonDoc): TenhouJson {
  return { ...miaiTenhou(epsilonReview(doc)), title: ['epsilon解析', ''] };
}

/** 解析のタイプ名（AIごとの表に出る名前） */
export function epsilonType(doc: EpsilonDoc): string {
  const name = (doc.model?.displayName ?? '').trim();
  if (!name) return 'Epsilon';
  return /epsilon/i.test(name) ? name : `Epsilon ${name}`;
}

/** 文書を、局ごとの判断にする（NAGAと同じ形。types は1つ） */
export function extractEpsilon(doc: EpsilonDoc): NagaSummary {
  const kyokus: NagaKyoku[] = [];
  for (const r of doc.rounds) {
    const k: NagaKyoku = { kyoku: r.roundIndex, honba: r.honba, decisions: [], calls: [] };
    kyokus.push(k);
    const evs = roundEvents(r);
    const byPos = new Map(evs.map((x) => [x.pos, x.ev]));
    const count = [0, 0, 0, 0];
    const kanOf: (Record<string, number> | null)[] = [null, null, null, null];
    let pos = r.firstEvent - 1;
    for (const s of r.steps) {
      if (isEvent(s)) {
        pos++;
        const e = byPos.get(pos);
        if (e?.type === 'dahai') count[e.actor!]++;
        continue;
      }
      if (s.chosen == null || !s.candidates.length) continue;
      const ps = probabilities(s.candidates, doc.temperature, s.probabilities);
      const acts = s.candidates.map((c) => ({ ...epsilonAction(c[0]), tiles: c[2] ?? null }));
      const chosen = acts[s.chosen];
      const own = acts.some((x) => x.type === 'DAHAI' || x.type === 'RIICHI_DAHAI' || x.type === 'ANKAN' || x.type === 'KAKAN' || x.type === 'TSUMO_AGARI' || x.type === 'KYUSHU_KYUHAI');
      if (own) {
        const kan = acts.some((x) => x.type === 'ANKAN' || x.type === 'KAKAN') ? kanOpts(acts, ps) : null;
        if (chosen.type === 'ANKAN' || chosen.type === 'KAKAN') { kanOf[s.seat] = { ...kan!, real: chosen.type === 'ANKAN' ? 1 : 2 }; continue; }
        if (chosen.type !== 'DAHAI' && chosen.type !== 'RIICHI_DAHAI') { kanOf[s.seat] = null; continue; }
        k.decisions.push(toDecision(s.seat, count[s.seat], acts, ps, s.chosen, kanOf[s.seat] ?? (kan ? { ...kan, real: 0 } : null)));
        kanOf[s.seat] = null;
        continue;
      }
      // ほかの家の打牌に対する、鳴き・ロンの判断（槍槓の判断は使わない）
      const cause = byPos.get(s.cause ?? pos);
      if (cause?.type !== 'dahai' || cause.actor === s.seat) continue;
      const o: Record<string, number> = {};
      acts.forEach((x, i) => {
        const n = callKey(x, cause.pai ?? '');
        if (n) o[n] = round3((o[n] ?? 0) + ps[i]);
      });
      const call: NagaCall = { seat: s.seat, from: cause.actor!, discardIndex: cause.index!, tile: cause.pai ?? '', opts: [o], real: callKey(chosen, cause.pai ?? '') ?? 'skip' };
      k.calls!.push(call);
    }
  }
  return { reportId: `epsilon:${doc.resultId}`, types: [epsilonType(doc)], kyokus };
}

type Act = ReturnType<typeof epsilonAction> & { tiles: string[] | null };
function callKey(x: Act, called: string): string | null {
  switch (x.type) {
    case 'PASS': return 'skip';
    case 'RON_AGARI': return 'hora';
    case 'PON': return 'pon';
    case 'DAIMINKAN': return 'daiminkan';
    case 'CHI': {
      const ts = (x.tiles ?? []).slice();
      const i = ts.findIndex((t) => plain(t) === plain(called));
      if (i >= 0) ts.splice(i, 1);
      return chiKind(called, ts);
    }
    default: return null;
  }
}

/** 槓の判断（skip・ankan・kakan の評価）。real は実際の槓（0 skip・1 ankan・2 kakan） */
function kanOpts(acts: Act[], ps: number[]): Record<string, number> {
  const o: Record<string, number> = { skip: 0 };
  acts.forEach((x, i) => {
    const n = x.type === 'ANKAN' ? 'ankan' : x.type === 'KAKAN' ? 'kakan' : 'skip';
    o[n] = round3((o[n] ?? 0) + ps[i]);
  });
  return o;
}

function toDecision(seat: number, discardIndex: number, acts: Act[], ps: number[], chosen: number, kan: Record<string, number> | null): NagaDecision {
  const real = acts[chosen].tile ?? '';
  // 同じ牌の手出し・ツモ切り・立直は1つの打牌にまとめ、赤五は普通の五にまとめる
  const dist = new Map<string, number>();
  const groups = new Map<string, number>();
  let reachP: number | null = null;
  acts.forEach((x, i) => {
    const isDiscard = x.type === 'DAHAI' || x.type === 'RIICHI_DAHAI';
    if (isDiscard) dist.set(plain(x.tile!), (dist.get(plain(x.tile!)) ?? 0) + ps[i]);
    if (x.type === 'RIICHI_DAHAI') reachP = (reachP ?? 0) + ps[i];
    const g = isDiscard ? `d:${plain(x.tile!)}` : x.type;
    groups.set(g, (groups.get(g) ?? 0) + ps[i]);
  });
  const sorted = [...dist].sort((x, y) => y[1] - x[1]);
  const best = [...groups].sort((x, y) => y[1] - x[1])[0]?.[0] ?? '';
  // 推奨の牌は赤かどうかも含めて、その牌の候補でいちばん高いもの
  const predAct = best.startsWith('d:') ? acts.map((x, i) => ({ x, p: ps[i] })).filter(({ x }) => (x.type === 'DAHAI' || x.type === 'RIICHI_DAHAI') && plain(x.tile!) === best.slice(2)).sort((a, b) => b.p - a.p)[0]?.x : null;
  const out: NagaDecision = {
    seat, discardIndex, real, pred: [predAct?.tile ?? null],
    realP: [round3(dist.get(plain(real)) ?? 0)],
    top: [sorted.filter(([, p]) => p >= 0.05).slice(0, 3).map(([tile, p]) => ({ tile, p: round3(p) }))],
    riichi: [reachP != null ? round3(reachP) : null],
    dist: [Object.fromEntries(sorted.filter(([, p]) => p >= 0.005).map(([t, p]) => [t, round3(p)]))],
    realRiichi: acts[chosen].type === 'RIICHI_DAHAI',
  };
  if (kan) {
    const { real: rk, ...o } = kan;
    out.kan = [o]; out.realKan = rk === 1 ? 'ankan' : rk === 2 ? 'kakan' : 'skip';
  }
  return out;
}

// ---- 読み込み ----
/** gzip（先頭が 1f 8b）なら展開して、JSON として読む */
export async function readEpsilonBytes(bytes: Uint8Array): Promise<EpsilonDoc> {
  let text: string;
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
    text = await new Response(stream).text();
  } else text = new TextDecoder().decode(bytes);
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new Error('ファイルを読めませんでした（epsilonの解析結果のファイルではありません）'); }
  return checkEpsilon(v);
}

/** 結果のファイル（.epsilon-reviewer.json.gz か、展開した .json）を読む */
export async function readEpsilonFile(file: Blob): Promise<EpsilonDoc> {
  return readEpsilonBytes(new Uint8Array(await file.arrayBuffer()));
}

/** アプリのサーバー経由で、共有リンク・ドライブのファイルの解析結果を読む */
export async function fetchEpsilon(url: string): Promise<EpsilonDoc> {
  const d = driveFileId(url);
  const res = await fetch(d ? `/api/epsilon?drive=${encodeURIComponent(d)}` : `/api/epsilon?url=${encodeURIComponent(url.trim())}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `epsilonの解析結果を読めませんでした（${res.status}）`);
  return checkEpsilon(body);
}
