// プレイヤー別のスタッツ：1局ずつの天鳳JSONから、家ごとの和了・放銃・立直・副露・流局時聴牌などを数え、
// 名前（名寄せ後の人）ごとに合計する。三人打ち（北抜き）も読めるように、局の進行は独自に追う。
import type { TenhouJson } from '../core/tenhou';
import { kindOf } from '../core/types';
import { matchStats, type NagaKyoku } from './naga';

// ---- 牌の種類（34種）----
/** 天鳳の牌の番号 → 0〜33（萬・筒・索・字）。赤五は五と同じ */
export const kind34 = (t: number): number => {
  const k = kindOf(t);
  if (k >= 41) return 27 + (k - 41);
  return (Math.floor(k / 10) - 1) * 9 + (k % 10) - 1;
};

function sets(c: number[], i: number): boolean {
  while (i < 34 && c[i] === 0) i++;
  if (i === 34) return true;
  if (c[i] >= 3) { c[i] -= 3; const ok = sets(c, i); c[i] += 3; if (ok) return true; }
  if (i < 27 && i % 9 <= 6 && c[i + 1] > 0 && c[i + 2] > 0) {
    c[i]--; c[i + 1]--; c[i + 2]--;
    const ok = sets(c, i);
    c[i]++; c[i + 1]++; c[i + 2]++;
    if (ok) return true;
  }
  return false;
}
const YAOCHU = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];
/** 手牌（種類ごとの枚数。副露は除いた 3n+2 枚）が和了の形か */
export function isComplete(c: number[]): boolean {
  const n = c.reduce((a, b) => a + b, 0);
  if (n % 3 !== 2) return false;
  for (let i = 0; i < 34; i++) {
    if (c[i] < 2) continue;
    c[i] -= 2; const ok = sets(c, 0); c[i] += 2;
    if (ok) return true;
  }
  if (n === 14) {
    if (c.every((x) => x === 0 || x === 2) && c.filter((x) => x === 2).length === 7) return true;
    if (YAOCHU.every((i) => c[i] >= 1) && YAOCHU.reduce((a, i) => a + c[i], 0) === 14) return true;
  }
  return false;
}
/** 聴牌なら待ちの種類（0〜33）。ノーテンなら空 */
export function waitsOf(c: number[]): number[] {
  const out: number[] = [];
  for (let k = 0; k < 34; k++) {
    if (c[k] >= 4) continue;
    c[k]++;
    if (isComplete(c)) out.push(k);
    c[k]--;
  }
  return out;
}

// ---- 1局ぶんの事実 ----
export type Status = 'riichi' | 'furo' | 'dama';
export type SeatFact = {
  seat: number;
  name: string;
  /** 打牌の数（槓・北抜きは数えない） */
  discards: number;
  /** チー・ポン・明槓をしたか */
  called: boolean;
  win?: { tsumo: boolean; points: number; turn: number; status: Status };
  dealIn?: { points: number; status: Status; to: Status[] };
  riichi?: {
    /** ほかの家が先に立直していた */
    chase: boolean;
    /** 後からほかの家が立直した */
    chased: boolean;
    /** 立直したときの待ちの残り（自分から見て）。手牌が分からない局は null */
    left: number | null;
    furiten: boolean | null;
  };
  /** 流局（荒牌）で聴牌だったか。途中流局・和了の局は undefined、分からなければ null */
  tenpaiAtDraw?: boolean | null;
};
/** 打牌したときの状況（弱点レポートで使う）。index はその家の何打目か（0から。NAGA の判断と同じ数え方） */
export type DiscardContext = {
  seat: number; index: number;
  /** ほかの家が先に立直している */
  othersRiichi: boolean;
  /** 自分が立直している（この打牌で立直するときは false） */
  selfRiichi: boolean;
  selfOpen: boolean;
  /** ほかの家が鳴いている */
  othersOpen: boolean;
  /** 立直している全員の現物か（立直している家が無ければ null） */
  safe: boolean | null;
};
export type RoundFacts = {
  players: 3 | 4; kind: 'agari' | 'draw' | 'abortive'; seats: SeatFact[];
  /** 手牌が記録と合わなかった家（待ち・聴牌を数えていない） */
  unknownHands: number[];
};

const ABORTIVE = /九種|四風|四家|四開|四槓|三家|途中/;
const digits = (s: string) => (s.match(/\d\d/g) ?? []).map(Number);

/** 和了の点数の文字列（例：30符2飜2900点、満貫2000-4000点、1000点∀）→ 和了者が得た素点（本場・供託を除く） */
export function pointsOf(s: string, players: number): number {
  const ko = /(\d+)-(\d+)点/.exec(s);
  if (ko) return Number(ko[1]) * (players - 2) + Number(ko[2]);
  const all = /(\d+)点∀/.exec(s);
  if (all) return Number(all[1]) * (players - 1);
  const ron = /(\d+)点/.exec(s);
  return ron ? Number(ron[1]) : 0;
}

/** 三人打ちか（名前が3人、またはルールの表示に「三」） */
export const playersOf = (json: TenhouJson): 3 | 4 =>
  (json.rule?.disp ?? '').includes('三') || json.name.filter((x) => x && x.trim()).length === 3 || (json.name.length === 4 && !json.name[3]) ? 3 : 4;

/**
 * 1局（天鳳JSONの log[0]）から家ごとの事実を出す。
 * unknownHands：手牌が記録どおりでない家（ランダムで組んだ家など）。待ち・聴牌は数えない
 */
export function roundFacts(json: TenhouJson, unknownHands: number[] = [], roundIndex = 0, onDiscard?: (c: DiscardContext) => void): RoundFacts {
  const r = json.log[roundIndex] as unknown[];
  const players = playersOf(json);
  const [[kyoku, honba = 0, kyotaku = 0], , doraAll] = r as [number[], number[], number[]];
  const takes = [0, 1, 2, 3].map((s) => ((r[5 + s * 3] as (number | string)[]) ?? []));
  const discs = [0, 1, 2, 3].map((s) => ((r[6 + s * 3] as (number | string)[]) ?? []));
  const hands = [0, 1, 2, 3].map((s) => { const c = Array(34).fill(0); for (const t of (r[4 + s * 3] as number[]) ?? []) c[kind34(t)]++; return c; });
  const bad = new Set(unknownHands); // 手牌が合わなくなった家も加える
  const pub = Array(34).fill(0); // 全員に見えている牌（河・副露・槓・抜き北・ドラ表示牌）
  const own: number[][] = [[], [], [], []]; // 自分の河の種類（フリテンの判定）
  const riichiAt: number[] = [-1, -1, -1, -1]; // 立直した順番（出来事の番号）
  const open = [false, false, false, false];
  const discards = [0, 0, 0, 0];
  const riichiInfo: (SeatFact['riichi'] | undefined)[] = [];
  const afterRiichi: Set<number>[] = [new Set(), new Set(), new Set(), new Set()]; // 立直のあとに誰かが切った牌の種類
  let kans = 0;
  let step = 0;
  const seenDora = () => (doraAll ?? []).slice(0, 1 + kans);
  const add = (s: number, t: number) => { hands[s][kind34(t)]++; };
  const remove = (s: number, t: number) => { const k = kind34(t); if (hands[s][k] > 0) hands[s][k]--; else bad.add(s); };
  const ti = [0, 0, 0, 0];
  const di = [0, 0, 0, 0];
  const last: (number | undefined)[] = [];
  const nextSeat = (s: number) => (s + 1) % players;
  const calledTile = (v: string) => { const m = /[cpm](\d\d)/.exec(v); return m ? Number(m[1]) : -1; };
  const fromOf = (seat: number, v: string) => {
    // 四人打ちだけ、記号の位置で相手を見分ける（三人打ちは鳴いた牌だけで照合）
    if (players === 3) return -1;
    const m = /[cpm]/.exec(v)!;
    if (m[0] === 'c' || m.index === 0) return (seat + 3) % 4;
    if (m.index === 2) return (seat + 2) % 4;
    return (seat + 1) % 4;
  };
  let cur = kyoku % 4;
  for (let guard = 0; guard < 2000; guard++) {
    const tk = takes[cur][ti[cur]];
    if (tk === undefined) break;
    ti[cur]++;
    if (typeof tk === 'number') { add(cur, tk); last[cur] = tk; }
    else {
      const ds = digits(tk);
      const called = calledTile(tk);
      const mine = [...ds]; mine.splice(mine.indexOf(called), 1);
      for (const t of mine) { remove(cur, t); pub[kind34(t)]++; }
      open[cur] = true;
      last[cur] = undefined;
      if (tk.includes('m')) kans++;
    }
    let d = discs[cur][di[cur]];
    let ended = false;
    while (d !== undefined && (d === 0 || typeof d === 'string') && !/^r/.test(String(d))) {
      di[cur]++;
      if (typeof d === 'string') {
        if (d.includes('a')) { const ts = digits(d); for (const t of ts) { remove(cur, t); pub[kind34(t)]++; } kans++; }
        else if (d.includes('k')) { const added = Number(/k(\d\d)/.exec(d)![1]); remove(cur, added); pub[kind34(added)]++; kans++; }
        else if (d.includes('f')) { const t = Number(/f(\d\d)/.exec(d)?.[1] ?? 44); remove(cur, t); pub[kind34(t)]++; }
      }
      const rin = takes[cur][ti[cur]];
      if (rin === undefined) { ended = true; break; }
      ti[cur]++;
      if (typeof rin === 'number') { add(cur, rin); last[cur] = rin; }
      d = discs[cur][di[cur]];
    }
    if (ended || d === undefined) break;
    di[cur]++;
    const riichi = typeof d === 'string';
    const n = riichi ? Number(String(d).slice(1)) : (d as number);
    const tile = n === 60 ? last[cur] : n;
    if (tile === undefined) break;
    const k34 = kind34(tile);
    if (onDiscard) {
      const rs = [0, 1, 2, 3].filter((o) => o !== cur && o < players && riichiAt[o] >= 0);
      onDiscard({
        seat: cur, index: discards[cur], othersRiichi: rs.length > 0, selfRiichi: riichiAt[cur] >= 0, selfOpen: open[cur],
        othersOpen: open.some((x, o) => o !== cur && x),
        safe: rs.length ? rs.every((o) => own[o].includes(k34) || afterRiichi[o].has(k34)) : null,
      });
    }
    remove(cur, tile);
    pub[k34]++;
    own[cur].push(k34);
    for (let o = 0; o < players; o++) if (riichiAt[o] >= 0) afterRiichi[o].add(k34);
    discards[cur]++;
    step++;
    if (riichi) {
      riichiAt[cur] = step;
      const known = !bad.has(cur);
      let left: number | null = null;
      let furiten: boolean | null = null;
      if (known) {
        const w = waitsOf(hands[cur]);
        const seen = Array(34).fill(0).map((_, k) => pub[k] + hands[cur][k]);
        for (const t of seenDora()) seen[kind34(t)]++;
        left = w.reduce((a, k) => a + (players === 3 && k >= 1 && k <= 7 ? 0 : Math.max(0, 4 - seen[k])), 0);
        furiten = w.some((k) => own[cur].includes(k));
        if (!w.length) { left = null; furiten = null; } // 記録の誤りで聴牌していない
      }
      riichiInfo[cur] = { chase: riichiAt.some((x, s) => s !== cur && x >= 0 && x < step), chased: false, left, furiten };
    }
    // 次の手番：この牌を鳴いた家（ツモなし）、いなければ下家
    let caller: number | undefined;
    for (let k = 1; k < players; k++) {
      const s = (cur + k) % players;
      const nx = takes[s][ti[s]];
      if (typeof nx !== 'string' || calledTile(nx) !== tile) continue;
      const f = fromOf(s, nx);
      if (f >= 0 && f !== cur) continue;
      if (caller === undefined || !nx.startsWith('c')) caller = s;
    }
    cur = caller ?? nextSeat(cur);
  }
  for (let s = 0; s < players; s++) {
    const ri = riichiInfo[s];
    if (ri) ri.chased = riichiAt.some((x, o) => o !== s && x > riichiAt[s]);
  }
  const statusOf = (s: number): Status => (riichiAt[s] >= 0 ? 'riichi' : open[s] ? 'furo' : 'dama');

  const raw = (r[16] as unknown[]) ?? [];
  const facts: SeatFact[] = [];
  for (let s = 0; s < players; s++) {
    facts.push({ seat: s, name: (json.name[s] ?? '').trim(), discards: discards[s], called: takes[s].some((x) => typeof x === 'string'), riichi: riichiInfo[s] });
  }
  let kind: RoundFacts['kind'];
  if (raw[0] === '和了') {
    kind = 'agari';
    // 立直棒（前からの供託と、この局で出た分）は最初の和了者が取る
    let sticks = kyotaku + riichiAt.filter((x) => x >= 0).length;
    for (let i = 1; i + 1 < raw.length; i += 2) {
      const info = raw[i + 1] as (number | string)[];
      const w = Number(info[0]); const from = Number(info[1]);
      // 点数の文字列が無い記録は、収支から本場と供託を引いて出す
      const delta = ((raw[i] as number[] | undefined) ?? [])[w] ?? 0;
      const pts = pointsOf(String(info[3] ?? ''), players) || Math.max(0, delta - honba * (players === 4 ? 300 : 200) - sticks * 1000);
      sticks = 0;
      const turn = discards[w] + 1;
      if (!facts[w]) continue;
      facts[w].win = { tsumo: w === from, points: pts, turn, status: statusOf(w) };
      if (w !== from && facts[from]) {
        const di2 = facts[from].dealIn ?? { points: 0, status: statusOf(from), to: [] };
        di2.points += pts;
        di2.to.push(statusOf(w));
        facts[from].dealIn = di2;
      }
    }
  } else if (ABORTIVE.test(String(raw[0] ?? ''))) {
    kind = 'abortive';
  } else {
    kind = 'draw';
    const deltas = (raw[1] as number[] | undefined) ?? [];
    const label = String(raw[0] ?? '');
    const byDeltas = label === '流局' && deltas.some((x) => x);
    for (let s = 0; s < players; s++) {
      if (label === '全員聴牌') facts[s].tenpaiAtDraw = true;
      else if (label === '全員不聴') facts[s].tenpaiAtDraw = false;
      else if (byDeltas) facts[s].tenpaiAtDraw = (deltas[s] ?? 0) > 0;
      else if (riichiAt[s] >= 0) facts[s].tenpaiAtDraw = true;
      else facts[s].tenpaiAtDraw = bad.has(s) ? null : waitsOf(hands[s]).length > 0;
    }
    // 収支が0で立直者がいれば全員聴牌
    if (label === '流局' && !byDeltas && riichiAt.some((x) => x >= 0)) for (const f of facts) f.tenpaiAtDraw = true;
  }
  return { players, kind, seats: facts, unknownHands: [...bad].sort() };
}

// ---- 人ごとの合計 ----
export type Ratio = { n: number; d: number };
export type PlayerStats = {
  games: number;
  rounds: number;
  win: Ratio; dealIn: Ratio; riichi: Ratio; furo: Ratio;
  winPoints: { sum: number; n: number };
  winTurn: { sum: number; n: number };
  drawTenpai: Ratio;
  riichiFirst: Ratio; riichiChase: Ratio; riichiChased: Ratio; riichiGood: Ratio; riichiFuriten: Ratio;
  riichiWin: Ratio; riichiDealIn: Ratio;
  winTsumo: Ratio; winRiichi: Ratio; winFuro: Ratio; winDama: Ratio;
  dealInRiichi: Ratio; dealInFuro: Ratio; dealInDama: Ratio;
  dealInToRiichi: Ratio; dealInToFuro: Ratio; dealInToDama: Ratio;
  dealInPoints: { sum: number; n: number };
};
const R = (): Ratio => ({ n: 0, d: 0 });
export const emptyStats = (): PlayerStats => ({
  games: 0, rounds: 0, win: R(), dealIn: R(), riichi: R(), furo: R(),
  winPoints: { sum: 0, n: 0 }, winTurn: { sum: 0, n: 0 }, drawTenpai: R(),
  riichiFirst: R(), riichiChase: R(), riichiChased: R(), riichiGood: R(), riichiFuriten: R(), riichiWin: R(), riichiDealIn: R(),
  winTsumo: R(), winRiichi: R(), winFuro: R(), winDama: R(),
  dealInRiichi: R(), dealInFuro: R(), dealInDama: R(), dealInToRiichi: R(), dealInToFuro: R(), dealInToDama: R(),
  dealInPoints: { sum: 0, n: 0 },
});
/** 良形とみなす、立直したときの待ちの残り枚数 */
export const GOOD_WAIT = 6;

/** 1家ぶんの事実を合計に足す */
export function addSeat(st: PlayerStats, f: SeatFact, kind: RoundFacts['kind']) {
  st.rounds++;
  const tick = (r: Ratio, yes: boolean) => { r.d++; if (yes) r.n++; };
  tick(st.win, !!f.win);
  tick(st.dealIn, !!f.dealIn);
  tick(st.riichi, !!f.riichi);
  tick(st.furo, f.called);
  if (f.win) {
    st.winPoints.sum += f.win.points; st.winPoints.n++;
    st.winTurn.sum += f.win.turn; st.winTurn.n++;
    tick(st.winTsumo, f.win.tsumo);
    tick(st.winRiichi, f.win.status === 'riichi'); tick(st.winFuro, f.win.status === 'furo'); tick(st.winDama, f.win.status === 'dama');
  }
  if (kind === 'draw' && f.tenpaiAtDraw != null) tick(st.drawTenpai, f.tenpaiAtDraw);
  const ri = f.riichi;
  if (ri) {
    tick(st.riichiFirst, !ri.chase); tick(st.riichiChase, ri.chase); tick(st.riichiChased, ri.chased);
    if (ri.left != null) tick(st.riichiGood, ri.left >= GOOD_WAIT);
    if (ri.furiten != null) tick(st.riichiFuriten, ri.furiten);
    tick(st.riichiWin, !!f.win); tick(st.riichiDealIn, !!f.dealIn);
  }
  if (f.dealIn) {
    st.dealInPoints.sum += f.dealIn.points; st.dealInPoints.n++;
    const s = f.dealIn.status;
    tick(st.dealInRiichi, s === 'riichi'); tick(st.dealInFuro, s === 'furo'); tick(st.dealInDama, s === 'dama');
    const to = f.dealIn.to;
    tick(st.dealInToRiichi, to.includes('riichi')); tick(st.dealInToFuro, to.includes('furo')); tick(st.dealInToDama, to.includes('dama'));
  }
}

// ---- 名寄せ ----
export type Alias = { alias: string; player_id: string };
export type Person = { id: string; name: string };
/** 牌譜の名前 → 人のキー（名寄せしていない名前はその名前のまま） */
export function personResolver(people: Person[], aliases: Alias[]) {
  const byId = new Map(people.map((p) => [p.id, p.name]));
  const map = new Map<string, string>();
  for (const a of aliases) { const n = byId.get(a.player_id); if (n) map.set(a.alias.trim(), n); }
  // 人の名前そのものも、その人とみなす
  for (const p of people) if (!map.has(p.name.trim())) map.set(p.name.trim(), p.name);
  return (raw: string) => map.get(raw.trim()) ?? raw.trim();
}

// ---- AI ----
export type StoredAi = { reportId: string; types: string[]; kyoku: NagaKyoku };
export type AiRow = { type: string; n: number; match: number; bad: number; judged: number; rounds: number };
/** 局の解析（新しい順）から、同じAI（名前）は新しい1つだけ残す。極雀はモデル名だけにする */
export function latestPerType(list: StoredAi[]): StoredAi[] {
  const seen = new Set<string>();
  return list.map((x) => {
    const types = x.types.map((t0) => {
      const t = t0.replace(/^極雀 /, '');
      if (seen.has(t)) return '';
      seen.add(t);
      return t;
    });
    return { ...x, types };
  }).filter((x) => x.types.some(Boolean));
}
/** 1局・1家ぶんのAIごとの一致・悪手・判定（評価のあった打牌）を足す */
export function addAi(rows: Map<string, AiRow>, list: StoredAi[], seat: number) {
  for (const s of matchStats(list, seat)) {
    if (!s.type) continue;
    const row = rows.get(s.type) ?? { type: s.type, n: 0, match: 0, bad: 0, judged: 0, rounds: 0 };
    row.n += s.n; row.match += s.match; row.bad += s.bad;
    rows.set(s.type, row);
  }
  for (const x of list) {
    x.types.forEach((t, ti) => {
      if (!t) return;
      const row = rows.get(t) ?? { type: t, n: 0, match: 0, bad: 0, judged: 0, rounds: 0 };
      const judged = x.kyoku.decisions.filter((d) => d.seat === seat && d.pred[ti] != null).length;
      row.judged += judged;
      row.rounds++;
      rows.set(t, row);
    });
  }
}

// ---- まとめ ----
export type StatInput = { roundId: string; gameId: string | null; json: TenhouJson; unknownHands: number[]; ai: StoredAi[] };
export type PlayerReport = {
  key: string;
  /** その人として数えた牌譜の名前 */
  names: string[];
  byPlayers: Record<3 | 4, { stats: PlayerStats; ai: AiRow[]; discards: number; analyzedRounds: number }>;
};

/** 全局を人ごとに集計する。analyzedOnly：解析を取り込んだ局だけ */
export function buildReports(inputs: StatInput[], resolve: (raw: string) => string, analyzedOnly: boolean): Map<string, PlayerReport> {
  const out = new Map<string, PlayerReport>();
  const games = new Map<string, Record<3 | 4, Set<string>>>();
  const aiRows = new Map<string, Record<3 | 4, Map<string, AiRow>>>();
  for (const x of inputs) {
    const ai = latestPerType(x.ai);
    if (analyzedOnly && !ai.length) continue;
    let facts: RoundFacts;
    try { facts = roundFacts(x.json, x.unknownHands); } catch { continue; }
    for (const f of facts.seats) {
      if (!f.name) continue;
      const key = resolve(f.name);
      let rep = out.get(key);
      if (!rep) {
        const blank = () => ({ stats: emptyStats(), ai: [], discards: 0, analyzedRounds: 0 });
        rep = { key, names: [], byPlayers: { 3: blank(), 4: blank() } };
        out.set(key, rep);
        games.set(key, { 3: new Set(), 4: new Set() });
        aiRows.set(key, { 3: new Map(), 4: new Map() });
      }
      if (!rep.names.includes(f.name)) rep.names.push(f.name);
      const p = rep.byPlayers[facts.players];
      addSeat(p.stats, f, facts.kind);
      p.discards += f.discards;
      games.get(key)![facts.players].add(x.gameId ?? x.roundId);
      if (ai.length) { p.analyzedRounds++; addAi(aiRows.get(key)![facts.players], ai, f.seat); }
    }
  }
  for (const [key, rep] of out) {
    for (const n of [3, 4] as const) {
      rep.byPlayers[n].stats.games = games.get(key)![n].size;
      rep.byPlayers[n].ai = [...aiRows.get(key)![n].values()].sort((a, b) => b.n - a.n || a.type.localeCompare(b.type));
    }
  }
  return out;
}
