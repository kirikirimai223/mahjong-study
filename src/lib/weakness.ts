// 弱点レポートと雀風：AIの解析を取り込んだ局から、場面（序盤・他家の立直のあと・終盤・鳴いているとき など）ごとの悪手率を出し、
// いちばん悪手の多い場面と、その代表的な悪手、次の対局で意識することを示す。雀風は4つの軸を、ほかのメンバーの平均と比べる。
import type { TenhouJson } from '../core/tenhou';
import { callBad, callMiss, decisionBad, decisionMisses, type NagaDecision } from './naga';
import { latestPerType, playersOf, roundFacts, type DiscardContext, type StatInput } from './playerStats';

export type SituationId = 'early' | 'vsRiichi' | 'late' | 'selfOpen' | 'othersOpen' | 'riichiCall' | 'call' | 'allLast';
export type Situation = { id: SituationId; label: string; short: string; tips: string[] };

/** 序盤とみなす巡目（この巡目まで） */
export const EARLY_TURN = 6;
/** 終盤とみなす巡目（この巡目から） */
export const LATE_TURN = 13;
/** 場面の悪手率を比べるのに要る判断の数 */
export const MIN_N = 10;

export const SITUATIONS: Situation[] = [
  { id: 'early', label: `序盤（${EARLY_TURN}巡目まで）`, short: '序盤', tips: [
    '孤立した字牌・端の牌と、くっつきの良い牌のどちらを残すかを見直しましょう',
    '切る前に、候補ごとの受け入れの枚数を数えてみましょう',
    'ドラや役牌を残す・手放す順番を、あらかじめ決めておきましょう',
  ] },
  { id: 'vsRiichi', label: '他家の立直のあと', short: '対立直', tips: [
    '立直が入ったら、まず現物と通りやすい筋が何枚あるかを数えましょう',
    '形の悪い1向聴より遠い手なら、安全な牌から切るのを基本にしましょう',
    '押すのは、良い待ちの聴牌か、打点のある手のときに絞りましょう',
  ] },
  { id: 'late', label: `終盤（${LATE_TURN}巡目から）`, short: '終盤', tips: [
    '残りのツモの回数で、聴牌まで届くかを考えましょう',
    '流局のときの聴牌料と、放銃したときの失点を比べましょう',
  ] },
  { id: 'selfOpen', label: '自分が鳴いているとき', short: '鳴いた後', tips: [
    '鳴いた後は手が短くなるので、安全な牌を1枚持っておきましょう',
    '役があるか、打点がいくつかを確かめてから押すかを決めましょう',
  ] },
  { id: 'othersOpen', label: '他家が鳴いているとき（立直なし）', short: '他家の鳴き', tips: [
    '鳴いた人の河と鳴いた牌から、染め手・役牌・トイトイを読みましょう',
    'ドラや役牌を切る時期に気をつけましょう',
  ] },
  { id: 'riichiCall', label: '立直するかの判断', short: '立直判断', tips: [
    '立直とダマで、和了りやすさと打点がどう変わるかを比べましょう',
    '待ちの残り枚数と、自分が親かどうかを確かめましょう',
  ] },
  { id: 'call', label: '鳴くかの判断', short: '鳴き判断', tips: [
    '鳴くと役が付くか、聴牌が速くなるかを確かめましょう',
    '鳴かずに門前で進めたときの打点と比べましょう',
  ] },
  { id: 'allLast', label: 'オーラス', short: 'オーラス', tips: [
    '順位を上げる・守るのに要る点数を、先に数えましょう',
    '順位が変わらない和了や、要らない放銃を避けましょう',
  ] },
];
export const situationOf = (id: SituationId) => SITUATIONS.find((s) => s.id === id)!;

export type BadMove = {
  roundId: string; seat: number; discardIndex: number;
  kyoku: number; honba: number;
  /** 何巡目（1から） */
  turn: number;
  /** 実際に切った牌と、AIの1番手（Mjai の牌名）。立直・槓だけが違ったときは同じ牌 */
  real: string; best: string | null;
  /** 実際の選択をAIが選ぶ割合（低いほど悪い） */
  p: number | null;
  situations: SituationId[];
};
export type Count = { n: number; bad: number };
export type TypeReport = {
  type: string;
  all: Count;
  /** AIのいちばん高い選択と同じだった判断の数 */
  match: number;
  by: Record<SituationId, Count>;
  /** 打牌の悪手（鳴きの判断は除く） */
  bads: BadMove[];
};
export type Ratio = { n: number; d: number };
/** 雀風のもと（AIのタイプに依らない数） */
export type StyleCounts = {
  /** 他家の立直のあとの打牌のうち、現物でない牌を切った数 */
  push: Ratio;
  /** 鳴いた局 */
  furo: Ratio;
  /** 立直できる局面になった局のうち、立直した局 */
  riichi: Ratio;
};
export type WeaknessEntry = { types: Map<string, TypeReport>; style: StyleCounts };
/** 人 → 三人打ち・四人打ちごと */
export type WeaknessData = Map<string, Record<3 | 4, WeaknessEntry>>;

const blankCount = (): Record<SituationId, Count> => Object.fromEntries(SITUATIONS.map((s) => [s.id, { n: 0, bad: 0 }])) as Record<SituationId, Count>;
const blankEntry = (): WeaknessEntry => ({ types: new Map(), style: { push: { n: 0, d: 0 }, furo: { n: 0, d: 0 }, riichi: { n: 0, d: 0 } } });
const typeOf = (e: WeaknessEntry, type: string) => {
  let t = e.types.get(type);
  if (!t) e.types.set(type, (t = { type, all: { n: 0, bad: 0 }, match: 0, by: blankCount(), bads: [] }));
  return t;
};

/** オーラスか（東風戦は東四局、ほかは南四局から。三人打ちは北家が無いので1つ前） */
export function isAllLast(json: TenhouJson, kyoku: number): boolean {
  const tonpu = /東/.test(json.rule?.disp ?? '') && !/南/.test(json.rule?.disp ?? '');
  const last = (tonpu ? 3 : 7) - (playersOf(json) === 3 ? 1 : 0);
  return kyoku >= last;
}

/** 打牌の判断が当てはまる場面 */
export function decisionSituations(d: NagaDecision, ti: number, c: DiscardContext | undefined, allLast: boolean): SituationId[] {
  const out: SituationId[] = [];
  const turn = d.discardIndex + 1;
  if (c) {
    if (turn <= EARLY_TURN && !c.othersRiichi) out.push('early');
    if (c.othersRiichi && !c.selfRiichi) out.push('vsRiichi');
    if (c.selfOpen) out.push('selfOpen');
    if (c.othersOpen && !c.othersRiichi) out.push('othersOpen');
  } else if (turn <= EARLY_TURN) out.push('early');
  if (turn >= LATE_TURN) out.push('late');
  if (d.riichi[ti] != null) out.push('riichiCall');
  if (allLast) out.push('allLast');
  return out;
}

/** 全局を人ごとに集計する。analyzedOnly：解析を取り込んだ局だけ（雀風の数にも効く） */
export function buildWeakness(inputs: StatInput[], resolve: (raw: string) => string, analyzedOnly = true): WeaknessData {
  const out: WeaknessData = new Map();
  for (const x of inputs) {
    const ai = latestPerType(x.ai);
    if (analyzedOnly && !ai.length) continue;
    const ctx = new Map<string, DiscardContext>();
    let facts;
    try { facts = roundFacts(x.json, x.unknownHands, 0, (c) => ctx.set(`${c.seat}-${c.index}`, c)); } catch { continue; }
    const head = (x.json.log[0] as [number[]])[0] ?? [0, 0];
    const [kyoku, honba = 0] = head;
    const allLast = isAllLast(x.json, kyoku);
    for (const f of facts.seats) {
      if (!f.name) continue;
      const key = resolve(f.name);
      let rec = out.get(key);
      if (!rec) out.set(key, (rec = { 3: blankEntry(), 4: blankEntry() }));
      const e = rec[facts.players];
      // 雀風（AIに依らない）
      for (const c of ctx.values()) {
        if (c.seat !== f.seat || !c.othersRiichi || c.selfRiichi || c.safe == null) continue;
        e.style.push.d++;
        if (!c.safe) e.style.push.n++;
      }
      e.style.furo.d++;
      if (f.called) e.style.furo.n++;
      const chance = ai.some((a) => a.kyoku.decisions.some((d) => d.seat === f.seat && d.riichi.some((r) => r != null)));
      if (chance) { e.style.riichi.d++; if (f.riichi) e.style.riichi.n++; }
      // AIのタイプごとの悪手
      for (const a of ai) {
        a.types.forEach((type, ti) => {
          if (!type) return;
          const t = typeOf(e, type);
          for (const d of a.kyoku.decisions) {
            if (d.seat !== f.seat) continue;
            if (d.pred[ti] == null && d.riichi[ti] == null && !d.kan?.[ti]) continue;
            const c = ctx.get(`${d.seat}-${d.discardIndex}`);
            if (c?.selfRiichi && d.riichi[ti] == null && !d.kan?.[ti]) continue; // 立直の後のツモ切りは判断に数えない
            const sits = decisionSituations(d, ti, c, allLast);
            const bad = decisionBad(d, ti, type);
            t.all.n++; if (bad) t.all.bad++;
            if (!decisionMisses(d, ti).length) t.match++;
            for (const s of sits) { t.by[s].n++; if (bad) t.by[s].bad++; }
            if (bad) t.bads.push({ roundId: x.roundId, seat: d.seat, discardIndex: d.discardIndex, kyoku, honba, turn: d.discardIndex + 1, real: d.real, best: d.pred[ti], p: d.realP[ti] ?? null, situations: sits });
          }
          for (const cl of a.kyoku.calls ?? []) {
            if (cl.seat !== f.seat || !cl.opts[ti]) continue;
            const bad = callBad(cl, ti, type);
            const sits: SituationId[] = ['call', ...(allLast ? ['allLast' as const] : [])];
            t.all.n++; if (bad) t.all.bad++;
            if (!callMiss(cl, ti)) t.match++;
            for (const s of sits) { t.by[s].n++; if (bad) t.by[s].bad++; }
          }
        });
      }
    }
  }
  // その家を解析していないタイプは除く
  for (const rec of out.values()) for (const e of [rec[3], rec[4]]) for (const [k, t] of e.types) if (!t.all.n) e.types.delete(k);
  return out;
}

export const rate = (c: { n: number; bad: number }) => (c.n ? c.bad / c.n : 0);
export const ratio = (r: Ratio) => (r.d ? r.n / r.d : null);

/** いちばん悪手の多い場面（判断が MIN_N 以上あり、全体の悪手率より高いもの）。無ければ null */
export function worstSituation(t: TypeReport): SituationId | null {
  const base = rate(t.all);
  let best: SituationId | null = null;
  for (const s of SITUATIONS) {
    const c = t.by[s.id];
    if (c.n < MIN_N || rate(c) <= base) continue;
    if (!best || rate(c) > rate(t.by[best])) best = s.id;
  }
  return best;
}

/** その場面の代表的な悪手（AIが選ぶ割合の低い順に n 個） */
export const examplesOf = (t: TypeReport, id: SituationId, n = 3) =>
  t.bads.filter((b) => b.situations.includes(id)).sort((a, b) => (a.p ?? 1) - (b.p ?? 1) || a.kyoku - b.kyoku || a.turn - b.turn).slice(0, n);

/** グループ（同じ人数の打ち方・同じタイプ）の場面ごとの合計と、雀風の合計。except の人は除く（その人とくらべるため） */
export function groupTotals(data: WeaknessData, players: 3 | 4, except?: string) {
  const types = new Map<string, { all: Count; match: number; by: Record<SituationId, Count> }>();
  const style: StyleCounts = { push: { n: 0, d: 0 }, furo: { n: 0, d: 0 }, riichi: { n: 0, d: 0 } };
  for (const [who, rec] of data) {
    if (who === except) continue;
    const e = rec[players];
    for (const k of ['push', 'furo', 'riichi'] as const) { style[k].n += e.style[k].n; style[k].d += e.style[k].d; }
    for (const t of e.types.values()) {
      let g = types.get(t.type);
      if (!g) types.set(t.type, (g = { all: { n: 0, bad: 0 }, match: 0, by: blankCount() }));
      g.all.n += t.all.n; g.all.bad += t.all.bad; g.match += t.match;
      for (const s of SITUATIONS) { g.by[s.id].n += t.by[s.id].n; g.by[s.id].bad += t.by[s.id].bad; }
    }
  }
  return { types, style };
}

export type StyleAxis = { id: 'push' | 'furo' | 'riichi' | 'ai'; label: string; low: string; high: string; me: number | null; group: number | null; d: number };
/** 雀風の4つの軸。me・group は 0〜1（AIとの近さは、そのタイプとの一致率） */
export function styleAxes(e: WeaknessEntry, group: ReturnType<typeof groupTotals>, type: string | null): StyleAxis[] {
  const t = type ? e.types.get(type) : undefined;
  const g = type ? group.types.get(type) : undefined;
  return [
    { id: 'push', label: '押し引き', low: '守り寄り', high: '攻め寄り', me: ratio(e.style.push), group: ratio(group.style.push), d: e.style.push.d },
    { id: 'furo', label: '手の進め方', low: '門前寄り', high: '鳴き寄り', me: ratio(e.style.furo), group: ratio(group.style.furo), d: e.style.furo.d },
    { id: 'riichi', label: '聴牌したら', low: 'ダマ寄り', high: '立直寄り', me: ratio(e.style.riichi), group: ratio(group.style.riichi), d: e.style.riichi.d },
    { id: 'ai', label: 'AIとの近さ', low: '自分流', high: 'AI寄り', me: t?.all.n ? t.match / t.all.n : null, group: g?.all.n ? g.match / g.all.n : null, d: t?.all.n ?? 0 },
  ];
}

/** ほかのメンバーの平均との差が小さいとみなす幅 */
export const SAME_BAND = 0.03;
/** 軸の一言（ほかのメンバーより〇〇寄り） */
export function axisWord(a: StyleAxis): string | null {
  if (a.me == null || a.group == null || !a.d) return null;
  const diff = a.me - a.group;
  if (Math.abs(diff) < SAME_BAND) return 'ほかのメンバーと同じくらい';
  return `ほかのメンバーより${diff > 0 ? a.high : a.low}`;
}
