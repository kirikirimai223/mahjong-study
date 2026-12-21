// Miai（riichi.miai.moe）の解析結果を読む。
// 解析の画面 https://riichi.miai.moe/r/<id> の中身は /api/reviews/<id> にある（アプリからは /api/miai?id=… を通す）
//   review.events    … 対局全体の Mjai の出来事（牌譜はここから天鳳形式に直す）
//   review.decisions … 判断ごとの評価。at は判断した時点の出来事の番号、options は選択肢と評価、played は実際に選んだもの
//   review.results   … 局ごとの結果（天鳳形式のまま）
import type { MiaiEval, NagaCall, NagaDecision, NagaKyoku, NagaSummary } from './naga';
import { MIAI_BAD_P, mjaiTile } from './naga';
import { callName, plain, round3, type Action } from './gokujan';
import { formatDiscard, formatTake, type TenhouJson } from '../core/tenhou';
import type { DiscardEntry, Seat, TakeEntry, Tile } from '../core/types';

type Ev = Action & {
  bakaze?: string; kyoku?: number; honba?: number; kyotaku?: number; oya?: number; dora_marker?: string;
  scores?: number[]; tehais?: string[][]; names?: string[]; ura_markers?: string[]; deltas?: number[];
};
/** classes：和了率（リーチ・ダマ・副露 × 打点6段階、1万分率）。reward：期待値（E[V]、1/100 pt）。前に取り込んだものには無い */
type Option = { event: Action; p: number; classes?: number[]; reward?: number | null };
/** matched が null：選べる手が1つだけの判断か、ほかの家の鳴き・ロンで流れて実際に選んだものが分からない判断（played も null）。サイトは一致率・悪手率に数えない */
type Decision = { at: number; played: number | null; matched?: boolean | null; bad?: boolean | null; options: Option[] };
/** 出来事 at の時点での、牌ごとの放銃率（seats は下家から順にほかの家 × 打点6段階、1万分率） */
type TileRisk = { at: number; tiles: { pai: string; seats: number[][] }[] };
export type MiaiReview = { names: string[]; seat: number; mode?: string; bot_name?: string; events: Ev[]; results: unknown[][]; decisions: Decision[]; tiles?: TileRisk[] };
export type MiaiResult = { id: string; review: MiaiReview };

const MODE: Record<string, string> = { avoid_fourth: 'ラス回避', standard: '', normal: '' };

/** 解析のURLから id を取り出す */
export function miaiId(url: string): string | null {
  const m = /miai\.moe\/r\/([0-9a-z]{8,40})/i.exec(url);
  return m ? m[1] : null;
}

const num = (p: string): Tile => {
  const t = mjaiTile(p);
  if (t == null) throw new Error(`牌の名前が読めません: ${p}`);
  return t;
};

/** Mjai の出来事を、局ごとの天鳳形式の牌譜（半荘1つ）にする */
export function miaiTenhou(r: MiaiReview): TenhouJson {
  const log: unknown[][] = [];
  let ki = -1;
  let cur: {
    head: unknown[]; dora: Tile[]; ura: Tile[];
    seats: { haipai: Tile[]; take: TakeEntry[]; discard: DiscardEntry[] }[];
    reach: boolean[]; pons: Map<string, { called: Tile; own: Tile[]; from: Seat }>[];
  } | null = null;
  const flush = () => {
    if (!cur) return;
    const round: unknown[] = [...cur.head, cur.dora, cur.ura];
    cur.seats.forEach((s, i) => round.push(s.haipai, s.take.map((t) => formatTake(i as Seat, t)), s.discard.map((d) => formatDiscard(i as Seat, d))));
    round.push(r.results[ki] ?? ['流局', [0, 0, 0, 0]]);
    log.push(round);
    cur = null;
  };
  for (const e of r.events) {
    const a = (e.actor ?? 0) as Seat;
    if (e.type === 'start_kyoku') {
      flush(); ki++;
      const ba = ['E', 'S', 'W', 'N'].indexOf(e.bakaze ?? 'E');
      cur = {
        head: [[ba * 4 + (e.kyoku ?? 1) - 1, e.honba ?? 0, e.kyotaku ?? 0], e.scores ?? [25000, 25000, 25000, 25000]],
        dora: [num(e.dora_marker ?? '')], ura: [],
        seats: (e.tehais ?? []).map((h) => ({ haipai: h.map(num), take: [], discard: [] })),
        reach: [false, false, false, false], pons: [0, 1, 2, 3].map(() => new Map()),
      };
      continue;
    }
    if (!cur) continue;
    const c = cur as NonNullable<typeof cur>;
    const s = c.seats[a];
    switch (e.type) {
      case 'tsumo': s.take.push({ kind: 'draw', tile: num(e.pai ?? '') }); break;
      case 'chi': s.take.push({ kind: 'chi', called: num(e.pai ?? ''), own: (e.consumed ?? []).map(num), from: e.target as Seat }); break;
      case 'pon': {
        const t: TakeEntry = { kind: 'pon', called: num(e.pai ?? ''), own: (e.consumed ?? []).map(num), from: e.target as Seat };
        s.take.push(t); c.pons[a].set(plain(e.pai ?? ''), { called: t.called, own: t.own, from: t.from });
        break;
      }
      case 'daiminkan':
        s.take.push({ kind: 'daiminkan', called: num(e.pai ?? ''), own: (e.consumed ?? []).map(num), from: e.target as Seat });
        s.discard.push({ kind: 'dummy' });
        break;
      case 'ankan': s.discard.push({ kind: 'ankan', tiles: (e.consumed ?? []).map(num) }); break;
      case 'kakan': {
        const p = c.pons[a].get(plain(e.pai ?? ''));
        if (!p) throw new Error('加槓のもとのポンが見つかりません');
        s.discard.push({ kind: 'kakan', added: num(e.pai ?? ''), called: p.called, own: p.own, from: p.from });
        break;
      }
      case 'reach': c.reach[a] = true; break;
      case 'dahai': {
        const riichi = c.reach[a];
        c.reach[a] = false;
        s.discard.push({ kind: 'discard', tile: e.tsumogiri ? 60 : num(e.pai ?? ''), tsumogiri: !!e.tsumogiri, riichi });
        break;
      }
      case 'dora': c.dora.push(num(e.dora_marker ?? '')); break;
      case 'hora': if (e.ura_markers?.length) c.ura = e.ura_markers.map(num); break;
    }
  }
  flush();
  const aka = r.events[0]?.type === 'start_game' && (r.events[0] as { aka_flag?: boolean }).aka_flag === false ? 0 : 1;
  const south = r.events.some((e) => e.type === 'start_kyoku' && e.bakaze === 'S');
  // 天鳳の牌譜と同じ書き方にする（既にある牌譜と同じか比べるため）
  return { title: ['Miai解析', ''], name: r.names, rule: { disp: `般${south ? '南' : '東'}喰${aka ? '赤' : ''}`, aka: 0, aka51: aka, aka52: aka, aka53: aka } as TenhouJson['rule'], log };
}

/**
 * 解析の名前：どの Miai（Miai A・Miai C などのモデル）か、どの方針（ラス回避など）か分かるようにする。
 * 例：bot_name「Miai C」・mode「avoid_fourth」→「Miai C（ラス回避）」。モデルが分からなければ「Miai」
 */
export function miaiTypeName(bot?: string | null, mode?: string | null): string {
  const b = (bot ?? '').trim();
  const name = !b ? 'Miai' : /^miai\b/i.test(b) ? `Miai${b.slice(4)}` : `Miai ${b}`;
  const m = MODE[mode ?? ''] ?? mode ?? '';
  return `${name}${m ? `（${m}）` : ''}`;
}

/**
 * サイトの一致率・悪手率の分母に入る判断か。サイトの印（matched）があればそれに従う。
 * 印が無いとき（jandemy の中で動かしたとき）は、選べる手が2つ以上ある判断だけ（確率が0の選択肢も、選べるなら数に入れる）
 */
function judged(d: Decision): boolean {
  if (d.played == null || !d.options[d.played] || d.matched === null) return false;
  return d.matched !== undefined || d.options.length > 1;
}
/** 悪手か。サイトの印があればそれ、無ければ（jandemy の中で動かしたときなど）サイトの決め方と同じ、選ぶ確率が1%未満 */
const isBad = (d: Decision) => judged(d) && (d.bad ?? d.options[d.played!].p < MIAI_BAD_P);

/** 解析結果を、局ごとの判断にする（NAGAと同じ形。types は1つ） */
export function extractMiai(res: MiaiResult): NagaSummary {
  const r = res.review;
  const type = miaiTypeName(r.bot_name, r.mode);
  const byAt = new Map(r.decisions.map((d) => [d.at, d]));
  const riskAt = new Map((r.tiles ?? []).map((t) => [t.at, t]));
  const evalOf = (seat: number, d: Decision) => miaiEval(d, riskAt.get(d.at), seat, r.names.length);
  const kyokus: NagaKyoku[] = [];
  let k: NagaKyoku | null = null;
  const count = [0, 0, 0, 0];
  let pending: Decision | null = null; // 自分の打牌の判断（打牌の出来事で決まる）
  let after: Decision | null = null; // 立直を宣言した後の打牌の判断
  let kanD: Decision | null = null;
  r.events.forEach((e, i) => {
    if (e.type === 'start_kyoku') {
      const ba = ['E', 'S', 'W', 'N'].indexOf(e.bakaze ?? 'E');
      k = { kyoku: ba * 4 + (e.kyoku ?? 1) - 1, honba: e.honba ?? 0, decisions: [], calls: [], tally: [{ seat: r.seat, n: 0, match: 0, bad: 0 }] };
      kyokus.push(k); count.fill(0); pending = after = kanD = null;
    }
    if (!k) return;
    const kk = k as NagaKyoku;
    const d = byAt.get(i);
    if (d && judged(d)) {
      const t = kk.tally![0]!;
      t.n++;
      if (d.matched ?? d.options[d.played!].p >= Math.max(...d.options.map((o) => o.p))) t.match++;
      if (isBad(d)) t.bad++;
    }
    const a = e.actor ?? -1;
    const who = d?.options[0]?.event.actor ?? (d?.options.find((o) => o.event.actor != null)?.event.actor);
    if (e.type === 'tsumo' || e.type === 'chi' || e.type === 'pon') {
      if (d && who === a) { pending = d; after = null; }
    } else if (e.type === 'reach') {
      if (d) after = d;
    } else if (e.type === 'ankan' || e.type === 'kakan') {
      if (d && who !== a) { /* 搶槓の判断は使わない */ } else { kanD = pending; pending = d && who === a ? d : null; }
    } else if (e.type === 'dahai') {
      if (pending || after) {
        const x = toDecision(a, count[a], e, pending ?? after!, pending ? after : null, kanD, evalOf(a, pending ?? after!), kanD ? evalOf(a, kanD) : null);
        x.bad = [[pending, after, kanD].some((y) => !!y && isBad(y))];
        kk.decisions.push(x);
      }
      pending = after = kanD = null;
      // ほかの家の打牌に対する、鳴き・ロンの判断
      if (d && who != null && who !== a) kk.calls!.push(toCall(who, a, count[a], e.pai ?? '', d));
      count[a]++;
    }
  });
  return { reportId: `miai:${res.id}`, types: [type], kyokus };
}

const playedEvent = (d: Decision) => (d.played == null ? undefined : d.options[d.played]?.event);

function toCall(seat: number, from: number, discardIndex: number, tile: string, d: Decision): NagaCall {
  const o: Record<string, number> = {};
  for (const x of d.options) {
    const n = callName(x.event);
    if (n) o[n] = round3((o[n] ?? 0) + x.p);
  }
  return { seat, from, discardIndex, tile, opts: [o], real: callName(playedEvent(d) ?? { type: 'none' }) ?? 'skip', bad: [isBad(d)] };
}

const SCALE = 10000;
const round4 = (v: number) => Math.round(v * SCALE) / SCALE;
/** 選択肢の名前：打牌なら牌（赤五は普通の五）、ほかは出来事の種類（reach・hora・ankan など） */
const optKey = (e: Action) => (e.type === 'dahai' ? plain(e.pai ?? '') : e.type);
/** 6段階ずつ3つに分ける */
const by6 = (v: number[]) => [v.slice(0, 6), v.slice(6, 12), v.slice(12, 18)];

/**
 * Miai の詳しい評価（期待値・和了率・放銃率）をまとめる。前に取り込んだもの（classes・reward が無い）は null
 * 同じ名前の選択肢（手出しとツモ切りなど）は1つにまとめる：確率は足し、和了率は確率で重みをつけて平均、期待値は上の方のもの
 */
export function miaiEval(d: Decision, risk: TileRisk | undefined, seat: number, players: number): MiaiEval | null {
  const hasAtk = d.options.some((o) => o.classes?.length === 18);
  const hasEv = d.options.some((o) => o.reward != null);
  if (!d.options.length || (!hasAtk && !hasEv && !risk)) return null;
  const groups = new Map<string, Option[]>();
  for (const o of d.options) { const k = optKey(o.event); groups.set(k, [...(groups.get(k) ?? []), o]); }
  const out: MiaiEval = { pick: optKey(d.options[0].event), real: optKey(playedEvent(d) ?? { type: 'none' }), p: {}, ev: {}, atk: {}, def: {} };
  for (const [k, list] of groups) {
    const p = list.reduce((s, o) => s + o.p, 0);
    out.p[k] = round4(p);
    if (list[0].reward != null) out.ev[k] = list[0].reward / 100;
    if (list[0].classes?.length === 18) {
      const w = (o: Option) => (p > 0 ? o.p / p : 1 / list.length);
      out.atk[k] = by6(Array.from({ length: 18 }, (_, i) => round4(list.reduce((s, o) => s + (o.classes?.[i] ?? 0) * w(o), 0) / SCALE)));
    }
  }
  // seats[r] は (seat + r + 1) の家。上家・対面・下家の列に置く（三麻で居ない家は null）
  const col: (number | null)[] = [null, null, null];
  for (let r = 0; r < players - 1; r++) col[3 - (((seat + r + 1) % players) - seat + 4) % 4] = r;
  for (const t of risk?.tiles ?? []) {
    const k = plain(t.pai);
    if (out.def[k]) continue;
    out.def[k] = col.map((r) => (r == null || !t.seats[r] ? null : t.seats[r].map((v) => round4(v / SCALE))));
  }
  return out;
}

function toDecision(seat: number, discardIndex: number, m: Ev, d: Decision, after: Decision | null, kanD: Decision | null, mi: MiaiEval | null = null, kanMi: MiaiEval | null = null): NagaDecision {
  const real = m.pai ?? '';
  const dist = new Map<string, number>();
  const add = (p: string, v: number) => dist.set(plain(p), (dist.get(plain(p)) ?? 0) + v);
  // 槓もできる局面（槓をせずに切った）では、打牌の評価を「槓をしないなら」の割合にする（槓が推奨でも、切る牌の推奨が見えるように）
  const isKan = (o: Option) => o.event.type === 'ankan' || o.event.type === 'kakan';
  const noKan = d.options.filter((o) => !isKan(o));
  const rest = noKan.reduce((s, o) => s + o.p, 0);
  const scale = noKan.length < d.options.length && rest > 0 ? 1 / rest : 1;
  let reachP: number | null = null;
  for (const o of noKan) {
    if (o.event.type === 'dahai') add(o.event.pai ?? '', o.p * scale);
    else if (o.event.type === 'reach') reachP = (reachP ?? 0) + o.p * scale;
  }
  const playedType = playedEvent(d)?.type;
  if (reachP != null && after) {
    for (const o of after.options) if (o.event.type === 'dahai') add(o.event.pai ?? '', reachP * o.p);
  } else if (reachP != null && playedType === 'reach') add(real, reachP);
  const sorted = [...dist].sort((x, y) => y[1] - x[1]);
  const best = [...noKan].sort((x, y) => y.p - x.p)[0]?.event;
  let pred: string | null = best?.type === 'dahai' ? best.pai ?? null : null;
  if (best?.type === 'reach') {
    const ab = after ? [...after.options].sort((x, y) => y.p - x.p)[0]?.event : null;
    pred = ab?.pai ?? (playedType === 'reach' ? real : null);
  }
  const out: NagaDecision = {
    seat, discardIndex, real, pred: [pred],
    realP: [round3(dist.get(plain(real)) ?? 0)],
    top: [sorted.filter(([, p]) => p >= 0.05).slice(0, 3).map(([tile, p]) => ({ tile, p: round3(p) }))],
    riichi: [reachP != null ? round3(reachP) : null],
    dist: [Object.fromEntries(sorted.filter(([, p]) => p >= 0.005).map(([t, p]) => [t, round3(p)]))],
    realRiichi: playedType === 'reach',
  };
  if (mi) out.miai = [mi];
  if (kanMi) out.kanMiai = [kanMi];
  const kanOf = (x: Decision) => {
    if (!x.options.some((o) => o.event.type === 'ankan' || o.event.type === 'kakan')) return null;
    const o: Record<string, number> = { skip: 0 };
    for (const y of x.options) {
      const n = y.event.type === 'ankan' || y.event.type === 'kakan' ? y.event.type : 'skip';
      o[n] = round3((o[n] ?? 0) + y.p);
    }
    return o;
  };
  const kd = kanD ?? d;
  const ko = kanOf(kd);
  if (ko) {
    const pt = playedEvent(kd)?.type;
    out.kan = [ko]; out.realKan = pt === 'ankan' || pt === 'kakan' ? pt : 'skip';
  }
  return out;
}

/** アプリのサーバー経由で解析結果を読む */
export async function fetchMiai(id: string): Promise<MiaiResult> {
  const res = await fetch(`/api/miai?id=${encodeURIComponent(id)}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `Miaiの解析結果を読めませんでした（${res.status}）`);
  return body as MiaiResult;
}
