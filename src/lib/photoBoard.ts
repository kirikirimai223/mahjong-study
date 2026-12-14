// 終局図の写真から局を作る。
// 写真（api/board-photo が読んだ結果）には、河・手牌・副露・ドラ表示牌が写っているが、
// 鳴かれた牌は河から消えていて、いつ鳴いたかも分からない。
// そこで各副露に「鳴いたあと最初に切った牌（鳴いた家の河の何枚目）」を入れてもらい、
// 手番を最初からたどって、鳴かれた牌を出した家の河のどこに戻すかを逆算する。
// 結果は牌譜エディタの局データ（EditorData）にして、あとはエディタの「出力」で天鳳形式に組む。
//
// 写真からは分からないので、エディタの補完（ランダム）に任せるもの：
//   ・配牌と毎巡のツモ（倒した手牌から逆算できない所）
//   ・手出し／ツモ切り（立直のあとはツモ切り、鳴いた直後は手出しになる）
//   ・伏せてあって写っていない手牌（見えていない牌からランダムに選ぶ）
import type { EditorData } from '../editor/main';
import { applyRiichiDefaults } from '../core/board';
import { kindOf, shimochaOf, tileName, type Meld, type RiverTile, type Seat, type Tile } from '../core/types';

// ---------- 写真の読み取り結果（api/board-photo の返り値） ----------

/** 写真の中の位置。手番は 手前 → 右 → 奥 → 左 の順（反時計回り） */
export type Pos = 'bottom' | 'right' | 'top' | 'left';
export const POSITIONS: Pos[] = ['bottom', 'right', 'top', 'left'];
export const POS_LABEL: Record<Pos, string> = { bottom: '手前', right: '右', top: '奥', left: '左' };

/** 牌の文字（1m〜9m, 0m=赤五萬, …, 1z〜7z=東南西北白發中） */
export const TILE_CODES = [
  ...['m', 'p', 's'].flatMap((s) => ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => `${n}${s}`)),
  ...['1', '2', '3', '4', '5', '6', '7'].map((n) => `${n}z`),
] as const;

export interface ReadMeld {
  /** kan_open＝明槓（大明槓か加槓）。ankan＝暗槓（両端が伏せてある） */
  kind: 'chi' | 'pon' | 'kan_open' | 'ankan';
  /** その家から見て左から右の順 */
  tiles: string[];
  /** 横向きの牌の位置（tiles の何番目か）。無ければ -1 */
  sideways: number;
}
export interface ReadSeat {
  /** 捨てた順（その家から見て、卓の中央に近い段から、左から右） */
  river: { tile: string; sideways: boolean }[];
  /** 見えている手牌（和了者は和了牌も含む）。伏せてあれば空 */
  hand: string[];
  handVisible: boolean;
  melds: ReadMeld[];
}
export interface PhotoRead {
  seats: Record<Pos, ReadSeat>;
  doraIndicators: string[];
  uraIndicators: string[];
  /** 読み取りに自信のない所など（人が直すときの手がかり） */
  notes: string;
}

/** 牌の文字 → 天鳳の牌コード（読めなければ null） */
export function tileOf(code: string): Tile | null {
  const m = /^([0-9])([mpsz])$/.exec(code.trim());
  if (!m) return null;
  const n = Number(m[1]);
  const suit = 'mpsz'.indexOf(m[2]);
  if (suit === 3) return n >= 1 && n <= 7 ? 40 + n : null;
  if (n === 0) return 51 + suit;
  return (suit + 1) * 10 + n;
}
/** 天鳳の牌コード → 牌の文字 */
export function codeOf(t: Tile): string {
  if (t >= 51 && t <= 53) return `0${'mps'[t - 51]}`;
  if (t >= 41) return `${t - 40}z`;
  return `${t % 10}${'mps'[Math.floor(t / 10) - 1]}`;
}

// ---------- 人が確かめ・書き足す下書き（席は起家を0とする番号） ----------

/** 鳴いたあと最初に切った牌：この家の写真の河の何枚目か（0から。河を切り終えてから自摸和了の前に槓したときは河の枚数）、
 *  または、その牌が他家に鳴かれて河に無いときは、鳴いた家と副露の番号 */
export type After = number | { seat: Seat; meld: number } | null;
export type DraftMeldKind = 'chi' | 'pon' | 'daiminkan' | 'kakan' | 'ankan';
export interface DraftMeld {
  kind: DraftMeldKind;
  /** 副露の牌すべて（鳴いた牌も含む）。その家から見て左から右 */
  tiles: Tile[];
  /** 鳴いた牌（横向きの牌）。暗槓には無い。加槓では元のポンで鳴いた牌 */
  called?: Tile;
  /** 誰から鳴いたか。暗槓には無い */
  from?: Seat;
  /** 鳴いた（槓した）あと最初に切った牌。未入力は null */
  after: After;
  /** 加槓だけ：元のポンのあと最初に切った牌 */
  ponAfter?: After;
}
export interface DraftSeat {
  river: { tile: Tile; riichi: boolean }[];
  hand: Tile[];
  /** 手牌が写っていたか（false なら見えていない牌からランダムに補う） */
  handVisible: boolean;
  melds: DraftMeld[];
}
export type DraftResult =
  | { kind: 'tsumo'; winner: Seat; winTile: Tile | null }
  | { kind: 'ron'; winner: Seat; from: Seat; winTile: Tile | null }
  | { kind: 'ryukyoku' };
export interface Draft {
  seats: [DraftSeat, DraftSeat, DraftSeat, DraftSeat];
  dora: Tile[];
  ura: Tile[];
  result: DraftResult;
  notes: string;
}

/** 写真の位置 → 席。手前の家が bottomSeat。右が下家、奥が対面、左が上家 */
export const seatOfPos = (bottomSeat: Seat, p: Pos): Seat => ((bottomSeat + POSITIONS.indexOf(p)) % 4) as Seat;

/** 横向きの牌の位置から、誰から鳴いたか（左端＝上家、右端＝下家、それ以外＝対面） */
export function fromOfSideways(caller: Seat, sideways: number, n: number): Seat | undefined {
  if (sideways < 0 || sideways >= n) return undefined;
  if (sideways === 0) return ((caller + 3) % 4) as Seat;
  if (sideways === n - 1) return shimochaOf(caller);
  return ((caller + 2) % 4) as Seat;
}

const tilesOf = (codes: string[]) => codes.map(tileOf).filter((t): t is Tile => t !== null);

/** 写真の読み取り結果を、席ごとの下書きにする */
export function draftFromRead(read: PhotoRead, bottomSeat: Seat): Draft {
  const seats = [0, 1, 2, 3].map(() => ({ river: [], hand: [], handVisible: false, melds: [] })) as unknown as Draft['seats'];
  for (const p of POSITIONS) {
    const s = seatOfPos(bottomSeat, p);
    const r = read.seats[p];
    if (!r) continue;
    seats[s] = {
      river: r.river.map((x) => ({ t: tileOf(x.tile), riichi: x.sideways })).filter((x) => x.t !== null).map((x) => ({ tile: x.t!, riichi: x.riichi })),
      hand: tilesOf(r.hand),
      handVisible: r.handVisible && r.hand.length > 0,
      melds: r.melds.map((m) => meldFromRead(m, s)).filter((m): m is DraftMeld => m !== null),
    };
    // 立直の横向きは1枚だけ（2枚以上あれば最初のものを使う）
    let seen = false;
    for (const x of seats[s].river) { if (x.riichi && seen) x.riichi = false; if (x.riichi) seen = true; }
  }
  return { seats, dora: tilesOf(read.doraIndicators), ura: tilesOf(read.uraIndicators), result: { kind: 'ryukyoku' }, notes: read.notes ?? '' };
}

function meldFromRead(m: ReadMeld, caller: Seat): DraftMeld | null {
  const tiles = tilesOf(m.tiles);
  if (tiles.length < 3) return null;
  if (m.kind === 'ankan') return { kind: 'ankan', tiles: tiles.slice(0, 4), after: null };
  const kind: DraftMeldKind = m.kind === 'kan_open' ? 'daiminkan' : m.kind;
  const side = m.sideways >= 0 && m.sideways < tiles.length ? m.sideways : kind === 'chi' ? 0 : -1;
  const from = kind === 'chi' ? (((caller + 3) % 4) as Seat) : fromOfSideways(caller, side, tiles.length);
  return { kind, tiles, called: side >= 0 ? tiles[side] : tiles[0], from, after: null };
}

// ---------- 鳴いた位置の逆算 ----------

export class PhotoError extends Error {
  constructor(message: string, readonly seat?: Seat) { super(message); }
}

/** 鳴き・槓のあと最初の打牌：写真の河の牌（位置）か、他家に鳴かれた牌（その副露の id） */
type Next = { vis: number } | { ev: number };
type Ev =
  | { id: number; type: 'call'; caller: Seat; source: Seat; next: Next; meld: DraftMeld; kind: 'chi' | 'pon' | 'daiminkan'; called: Tile; own: Tile[] }
  | { id: number; type: 'kan'; caller: Seat; next: Next; meld: DraftMeld; kind: 'ankan' | 'kakan'; ponId?: number };

type Entry = { vis: number } | { ev: number };
interface St {
  cur: Seat;
  drawn: boolean; // この手番はツモから始まった（チー・ポンの後ではない）
  must: Next | null; // 鳴いた直後の打牌はこれ
  ptr: number[]; // 写真の河の、次に切る位置
  done: number[]; // 済んだ鳴き・槓の id（済んだ順）
  rivers: Entry[][]; // 鳴かれた牌も入れた河
  kanAt: Map<number, number>; // 槓の id → そのときの河の枚数（afterOwnDiscard）
  lastVisible: Seat | null; // 最後の打牌が写真の河の牌ならその家（鳴かれた牌なら null）
}

/** 鳴かれた牌を河に戻し、天鳳形式に組める局データの席にする */
export function solveCalls(d: Draft, dealer: Seat): { rivers: RiverTile[][]; melds: Meld[][]; hands: Tile[][]; winTile?: Tile } {
  const seats = d.seats.map((s) => ({ ...s, river: [...s.river], hand: [...s.hand] }));
  const r = d.result;
  let winTile: Tile | undefined;
  // 和了牌：和了者の手牌に入っていれば抜く。ロンなら放銃者の河の最後に置く
  if (r.kind !== 'ryukyoku') {
    if (r.winTile == null) throw new PhotoError('和了牌を選んでください', r.winner);
    const w = seats[r.winner];
    const need = 13 - 3 * d.seats[r.winner].melds.length;
    const i = w.hand.indexOf(r.winTile);
    if (w.hand.length > need && i >= 0) w.hand.splice(i, 1);
    if (r.kind === 'tsumo') winTile = r.winTile;
    else {
      const dr = seats[r.from].river;
      const last = dr[dr.length - 1];
      if (!last || kindOf(last.tile) !== kindOf(r.winTile)) dr.push({ tile: r.winTile, riichi: false });
    }
  }

  // 鳴き・槓の一覧（next は後で埋める）
  const evs: Ev[] = [];
  const pending: { ev: Ev; after: After | undefined; caller: Seat; where: string }[] = [];
  const callIdOf = new Map<DraftMeld, number>(); // 副露 → その鳴き（加槓は元のポン）の id
  seats.forEach((s, c) => s.melds.forEach((m, mi) => {
    const caller = c as Seat;
    const where = `${mi + 1}つ目の副露`;
    const dummy: Next = { vis: -1 };
    if (m.kind === 'ankan') {
      const ev: Ev = { id: evs.length, type: 'kan', caller, next: dummy, meld: m, kind: 'ankan' };
      evs.push(ev); pending.push({ ev, after: m.after, caller, where: `${where}（暗槓）` });
      return;
    }
    if (m.from === undefined || m.called === undefined) throw new PhotoError(`${where}：誰から鳴いたかを選んでください`, caller);
    if (m.from === caller) throw new PhotoError(`${where}：自分からは鳴けません`, caller);
    if (m.kind === 'chi' && m.from !== (caller + 3) % 4) throw new PhotoError(`${where}：チーは上家からしかできません`, caller);
    const own = [...m.tiles];
    const ci = own.indexOf(m.called);
    if (ci < 0) throw new PhotoError(`${where}：鳴いた牌が副露の中にありません`, caller);
    own.splice(ci, 1);
    const callKind = m.kind === 'kakan' ? 'pon' : m.kind;
    if (own.length !== (m.kind === 'chi' || m.kind === 'pon' ? 2 : 3)) throw new PhotoError(`${where}：牌の数が合いません`, caller);
    if (callKind === 'chi') {
      const ks = [m.called, ...own].map(kindOf).sort((a, z) => a - z);
      if (ks[0] >= 40 || Math.floor(ks[0] / 10) !== Math.floor(ks[2] / 10) || ks[1] !== ks[0] + 1 || ks[2] !== ks[0] + 2) throw new PhotoError(`${where}：チーの3枚が順子になっていません`, caller);
    } else if (![m.called, ...own].every((t) => kindOf(t) === kindOf(m.called!))) throw new PhotoError(`${where}：同じ牌になっていません`, caller);
    if (m.kind === 'kakan') {
      // 加槓：ポンの2枚と、あとから足した1枚（赤があれば、足したのは赤以外にしておく）
      const added = own.find((t) => t === kindOf(t)) ?? own[0];
      const ponOwn = [...own]; ponOwn.splice(ponOwn.indexOf(added), 1);
      const pon: Ev = { id: evs.length, type: 'call', caller, source: m.from, next: dummy, meld: m, kind: 'pon', called: m.called, own: ponOwn };
      evs.push(pon); pending.push({ ev: pon, after: m.ponAfter, caller, where: `${where}（加槓の元のポン）` });
      callIdOf.set(m, pon.id);
      const kan: Ev = { id: evs.length, type: 'kan', caller, next: dummy, meld: m, kind: 'kakan', ponId: pon.id };
      evs.push(kan); pending.push({ ev: kan, after: m.after, caller, where: `${where}（加槓）` });
      return;
    }
    const ev: Ev = { id: evs.length, type: 'call', caller, source: m.from, next: dummy, meld: m, kind: callKind as 'chi' | 'pon' | 'daiminkan', called: m.called, own };
    evs.push(ev); pending.push({ ev, after: m.after, caller, where });
    callIdOf.set(m, ev.id);
  }));
  for (const p of pending) {
    const a = p.after;
    if (a == null) throw new PhotoError(`${p.where}：鳴いたあと最初に切った牌を選んでください`, p.caller);
    if (typeof a === 'number') {
      if (a < 0 || a > seats[p.caller].river.length) throw new PhotoError(`${p.where}：鳴いたあとに切った牌の位置が河の外です`, p.caller);
      p.ev.next = { vis: a };
    } else {
      const m = seats[a.seat]?.melds[a.meld];
      const id = m ? callIdOf.get(m) : undefined;
      const f = id === undefined ? undefined : evs[id];
      if (!f || f.type !== 'call' || f.source !== p.caller) throw new PhotoError(`${p.where}：鳴いたあとに切った牌として選んだ副露が、この家から鳴いたものではありません`, p.caller);
      p.ev.next = { ev: f.id };
    }
  }

  const len = seats.map((s) => s.river.length);
  const tsumoWinner = r.kind === 'tsumo' ? r.winner : undefined;
  let budget = 200000;

  const isDone = (st: St, id: number) => st.done.includes(id);
  const clone = (st: St): St => ({ ...st, ptr: [...st.ptr], done: [...st.done], rivers: st.rivers.map((x) => [...x]), kanAt: new Map(st.kanAt) });
  const sameNext = (a: Next, b: Next) => ('vis' in a && 'vis' in b && a.vis === b.vis) || ('ev' in a && 'ev' in b && a.ev === b.ev);
  // まだの鳴き・槓のうち、その後の打牌がもう済んでしまったもの → この道は行き止まり
  const dead = (st: St) => evs.some((e) => !isDone(st, e.id) && ('vis' in e.next ? st.ptr[e.caller] > e.next.vis : isDone(st, e.next.ev)));

  /** この打牌（next）の直前の槓を済ませる（ツモから始まった手番だけ） */
  function doKans(st: St, next: Next): St | null {
    for (const e of evs) {
      if (e.type !== 'kan' || e.caller !== st.cur || isDone(st, e.id) || !sameNext(e.next, next)) continue;
      if (!st.drawn) return null;
      if (e.kind === 'kakan' && !isDone(st, e.ponId!)) return null;
      st.done.push(e.id);
      st.kanAt.set(e.id, st.rivers[st.cur].length);
    }
    return st;
  }

  function finished(st: St): boolean {
    if (r.kind === 'tsumo') return false; // 自摸は手番の頭で判定する
    const allVisible = st.ptr.every((p, s) => p === len[s]);
    if (!allVisible || st.done.length !== evs.length || st.lastVisible === null) return false;
    return r.kind === 'ron' ? st.lastVisible === r.from : true;
  }

  function step(st0: St): St | null {
    if (--budget < 0) throw new PhotoError('鳴きの位置の組み合わせが多すぎて決められませんでした。鳴いたあとに切った牌を確かめてください');
    if (dead(st0)) return null;
    if (finished(st0)) return st0;
    const cur = st0.cur;
    // 自摸和了：和了者の手番で、河を全部切り終え、ほかの鳴きも済んでいる（嶺上開花なら最後の槓も）
    if (tsumoWinner === cur && st0.drawn && !st0.must && st0.ptr.every((p, s) => p === len[s])) {
      const st = doKans(clone(st0), { vis: len[cur] });
      if (st && st.done.length === evs.length) return st;
    }
    // 1) 鳴かれる牌を切る（写真の河には無い牌）
    const must = st0.must;
    if (!must || 'ev' in must) {
      const calls = evs.filter((e): e is Extract<Ev, { type: 'call' }> => e.type === 'call' && !isDone(st0, e.id) && e.source === cur
        && (!must || ('ev' in must && must.ev === e.id))
        && (!('vis' in e.next) || st0.ptr[e.caller] === e.next.vis)
        && (e.kind !== 'chi' || e.caller === shimochaOf(cur)));
      for (const e of calls) {
        const st = doKans(clone(st0), { ev: e.id });
        if (!st) continue;
        st.rivers[cur].push({ ev: e.id });
        st.done.push(e.id);
        st.cur = e.caller;
        st.drawn = e.kind === 'daiminkan'; // 大明槓は嶺上牌を引く
        st.must = e.next;
        st.lastVisible = null;
        const got = step(st);
        if (got) return got;
      }
    }
    // 2) 写真の河の次の牌を切る
    if (st0.ptr[cur] < len[cur] && (!must || 'vis' in must)) {
      const st = doKans(clone(st0), { vis: st0.ptr[cur] });
      if (st) {
        st.rivers[cur].push({ vis: st.ptr[cur]++ });
        st.lastVisible = cur;
        st.cur = shimochaOf(cur);
        st.drawn = true;
        st.must = null;
        const got = step(st);
        if (got) return got;
      }
    }
    return null;
  }

  const start: St = { cur: dealer, drawn: true, must: null, ptr: [0, 0, 0, 0], done: [], rivers: [[], [], [], []], kanAt: new Map(), lastVisible: null };
  const end = step(start);
  if (!end) throw new PhotoError(explainFailure(d, seats.map((s) => s.river.length)));

  // 河（鳴かれた牌を戻したもの）
  const riverPos = new Map<number, number>();
  const rivers: RiverTile[][] = end.rivers.map((entries, s) => applyRiichiDefaults(entries.map((x, i) => {
    if ('vis' in x) {
      const v = seats[s].river[x.vis];
      return v.riichi ? { tile: v.tile, riichi: true } : { tile: v.tile };
    }
    const e = evs[x.ev] as Extract<Ev, { type: 'call' }>;
    riverPos.set(e.id, i);
    return { tile: e.called, calledBy: e.caller };
  })));
  // 副露（鳴いた順）
  const melds: Meld[][] = [[], [], [], []];
  const meldIndex = new Map<number, number>();
  for (const id of end.done) {
    const e = evs[id];
    const list = melds[e.caller];
    if (e.type === 'call') {
      meldIndex.set(e.id, list.length);
      list.push({ kind: e.kind, from: e.source, riverIndex: riverPos.get(e.id)!, called: e.called, own: [...e.own] });
    } else if (e.kind === 'ankan') {
      list.push({ kind: 'ankan', tiles: [...e.meld.tiles], afterOwnDiscard: end.kanAt.get(e.id)! });
    } else {
      const pon = evs[e.ponId!] as Extract<Ev, { type: 'call' }>;
      const added = [...e.meld.tiles];
      for (const t of [pon.called, ...pon.own]) added.splice(added.indexOf(t), 1);
      list.push({ kind: 'kakan', ponIndex: meldIndex.get(pon.id)!, added: added[0], afterOwnDiscard: end.kanAt.get(e.id)! });
    }
  }
  return { rivers, melds, hands: seats.map((s) => s.hand), winTile };
}

/** 組めなかったときの、ありそうな理由 */
function explainFailure(d: Draft, len: number[]): string {
  // 家ごとの打牌数（鳴かれた牌も含む）。鳴きで手番が飛ばない限り、差は1枚まで
  const turns = [0, 1, 2, 3].map((s) => len[s] + d.seats.reduce((n, x) => n + x.melds.filter((m) => m.kind !== 'ankan' && m.from === s).length, 0));
  const calls = d.seats.reduce((n, s) => n + s.melds.filter((m) => m.kind !== 'ankan').length, 0);
  const spread = Math.max(...turns) - Math.min(...turns);
  const hint = spread > 1 + calls
    ? `家ごとの打牌数（鳴かれた牌も含めて ${turns.join('・')} 枚）の差が大きすぎます。河の読み取り漏れや、手前の家・親の選び方を確かめてください`
    : '鳴いたあと最初に切った牌の位置、誰から鳴いたか、結果（最後に切った家）を確かめてください';
  return `手番の順に並べられませんでした。${hint}`;
}

// ---------- 局データにする ----------

/** 赤ありのルールでの全136枚 */
function fullSet(aka: boolean): Tile[] {
  const all: Tile[] = [];
  for (const s of [10, 20, 30]) for (let n = 1; n <= 9; n++) for (let k = 0; k < 4; k++) all.push(aka && n === 5 && k === 0 ? 51 + s / 10 - 1 : s + n);
  for (let t = 41; t <= 47; t++) for (let k = 0; k < 4; k++) all.push(t);
  return all;
}

/** 下書きから、牌譜エディタの局データを作る。base は今の局（名前・局・点数・ルールを引き継ぐ） */
export function editorFromDraft(d: Draft, base: EditorData, random: () => number = Math.random): { data: EditorData; randomHands: Seat[] } {
  const dealer = (Number(base.setup.kyoku) % 4) as Seat;
  const solved = solveCalls(d, dealer);
  return toEditor(d, base, solved, solved.melds.map((ms) => ms.filter((m) => m.kind !== 'kakan').length), [], random);
}

/**
 * 鳴いた時期を入れずに、写真のとおりにエディタへ入れる。河・見えている手牌・副露・ドラ・結果を入れる。
 * 鳴かれた牌は仮に鳴かれた家の河の最後に置くので、エディタで「鳴いた後に切った牌」を選んで正しい位置に直す（pending に一覧を返す）。
 */
export function editorAsIs(d: Draft, base: EditorData, random: () => number = Math.random): { data: EditorData; randomHands: Seat[]; pending: { seat: Seat; text: string }[] } {
  const r = d.result;
  const hands = d.seats.map((s) => [...s.hand]);
  const rivers: RiverTile[][] = d.seats.map((s) => applyRiichiDefaults(s.river.map((v) => (v.riichi ? { tile: v.tile, riichi: true } : { tile: v.tile }))));
  // ロン牌が放銃者の河の最後に写っていれば、いったん外す（鳴かれた牌を置いたあと、最後に戻す）
  let ronTile: RiverTile | undefined;
  if (r.kind === 'ron' && r.winTile != null) {
    const dr = rivers[r.from];
    const last = dr[dr.length - 1];
    ronTile = last && kindOf(last.tile) === kindOf(r.winTile) ? dr.pop() : { tile: r.winTile };
  }
  // 副露は仮に入れる：鳴かれた牌を、鳴かれた家の河の最後に置く（位置はエディタで「鳴いた後に切った牌」を選んで直す）
  const melds: Meld[][] = [[], [], [], []];
  const pending: { seat: Seat; text: string }[] = [];
  const extra: Tile[] = [];
  const rel = (from: Seat, k: number) => `${'下対上'[(from - k + 4) % 4 - 1] ?? ''}家`;
  d.seats.forEach((s, k) => s.melds.forEach((m) => {
    if (m.kind === 'ankan') {
      melds[k].push({ kind: 'ankan', tiles: [...m.tiles], afterOwnDiscard: typeof m.after === 'number' ? m.after : rivers[k].length });
      return;
    }
    const label = `${KIND_NAME_JA[m.kind]} ${tilesText(m.tiles)}`;
    const own = [...m.tiles];
    const ci = m.called === undefined ? -1 : own.indexOf(m.called);
    if (m.from === undefined || m.from === k || ci < 0 || (m.kind === 'kakan' && own.length < 4)) {
      extra.push(...m.tiles);
      pending.push({ seat: k as Seat, text: `${label}：誰から鳴いたか分からないので入れていません。エディタの「副露」で入れてください` });
      return;
    }
    own.splice(ci, 1);
    const from = m.from;
    rivers[from].push({ tile: m.called!, calledBy: k as Seat });
    const riverIndex = rivers[from].length - 1;
    if (m.kind === 'kakan') {
      const added = own.pop()!;
      melds[k].push({ kind: 'pon', from, riverIndex, called: m.called!, own });
      melds[k].push({ kind: 'kakan', ponIndex: melds[k].length - 1, added, afterOwnDiscard: rivers[k].length });
    } else {
      melds[k].push({ kind: m.kind, from, riverIndex, called: m.called!, own });
    }
    pending.push({ seat: k as Seat, text: `${label}（${rel(from, k)}から）：鳴かれた牌を仮に${rel(from, k)}の河の最後に置きました` });
  }));
  let winTile: Tile | undefined;
  if (r.kind !== 'ryukyoku' && r.winTile != null) {
    const need = 13 - 3 * d.seats[r.winner].melds.length;
    const w = hands[r.winner];
    const i = w.indexOf(r.winTile);
    if (w.length > need && i >= 0) w.splice(i, 1);
    if (r.kind === 'tsumo') winTile = r.winTile;
    else if (ronTile) rivers[r.from].push(ronTile);
  }
  const meldCount = d.seats.map((s) => s.melds.length);
  return { ...toEditor(d, base, { rivers, melds, hands, winTile }, meldCount, extra, random), pending };
}
const KIND_NAME_JA: Record<DraftMeldKind, string> = { chi: 'チー', pon: 'ポン', daiminkan: '大明槓', kakan: '加槓', ankan: '暗槓' };

/** 河・副露・手牌を局データにする。写っていない手牌は、卓の上に見えていない牌から補う（13 − 3×副露の数） */
function toEditor(d: Draft, base: EditorData, solved: { rivers: RiverTile[][]; melds: Meld[][]; hands: Tile[][]; winTile?: Tile },
  meldCount: number[], extra: Tile[], random: () => number): { data: EditorData; randomHands: Seat[] } {
  const aka = (base.rule?.aka ?? 1) !== 0;
  const pool = fullSet(aka);
  const take = (t: Tile) => { const i = pool.indexOf(t); if (i >= 0) pool.splice(i, 1); else { const j = pool.findIndex((x) => kindOf(x) === kindOf(t)); if (j >= 0) pool.splice(j, 1); } };
  [...d.dora, ...d.ura, ...extra].forEach(take);
  if (solved.winTile !== undefined) take(solved.winTile);
  solved.rivers.forEach((rv) => rv.forEach((x) => take(x.tile)));
  solved.melds.forEach((ms) => ms.forEach((m) => {
    if (m.kind === 'ankan') m.tiles.forEach(take); else if (m.kind === 'kakan') take(m.added); else m.own.forEach(take);
  }));
  const randomHands: Seat[] = [];
  const hands = solved.hands.map((h, s) => { if (d.seats[s].handVisible && h.length) h.forEach(take); return h; });
  hands.forEach((h, s) => {
    if (d.seats[s].handVisible && h.length) return;
    const n = 13 - 3 * meldCount[s];
    const got: Tile[] = [];
    for (let k = 0; k < n && pool.length; k++) got.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
    hands[s] = got.sort((a, z) => kindOf(a) - kindOf(z) || a - z);
    randomHands.push(s as Seat);
  });
  const r = d.result;
  const result = r.kind === 'ryukyoku'
    ? { kind: 'ryukyoku' as const, winner: 0, from: 1, winTile: null, deltas: [0, 0, 0, 0], points: '', yaku: '', reason: '流局' }
    : { kind: 'agari' as const, winner: r.winner, from: r.kind === 'tsumo' ? r.winner : r.from, winTile: r.kind === 'tsumo' ? r.winTile : null, deltas: [0, 0, 0, 0], points: '', yaku: '', reason: '流局' };
  const data: EditorData = {
    me: base.me,
    names: [...base.names],
    rule: { ...base.rule },
    setup: { ...base.setup, doraIndicators: [...d.dora], uraIndicators: [...d.ura] },
    // handGuessed：写真に写っていなくてランダムで補った手牌（開始時の手牌を入れたら、エディタはこれを使わない）
    seats: [0, 1, 2, 3].map((s) => ({ haipai: [], river: solved.rivers[s], melds: solved.melds[s], hand: hands[s], ...(randomHands.includes(s as Seat) ? { handGuessed: true } : {}) })),
    result,
  };
  return { data, randomHands };
}

/** 下書きの、家ごとの枚数の確認（手牌＋副露が13枚か。和了者は14枚でもよい） */
export function seatIssues(d: Draft, s: Seat): string[] {
  const b = d.seats[s];
  const out: string[] = [];
  const kans = b.melds.filter((m) => m.kind !== 'chi' && m.kind !== 'pon').length;
  const n = b.hand.length + b.melds.reduce((a, m) => a + m.tiles.length, 0) - kans;
  const winner = d.result.kind !== 'ryukyoku' && d.result.winner === s;
  if (b.handVisible && n !== 13 && !(winner && n === 14)) out.push(`手牌と副露で${n}枚です（13枚${winner ? 'か、和了牌を入れて14枚' : ''}のはず）`);
  b.melds.forEach((m, i) => {
    if (m.after == null || (m.kind === 'kakan' && m.ponAfter == null)) out.push(`${i + 1}つ目の副露：鳴いたあと最初に切った牌が未入力です`);
  });
  return out;
}

/** 表示用：牌の並び */
export const tilesText = (ts: Tile[]) => ts.map(tileName).join(' ');

/** 手前の家を変える：席を k だけずらす（手前の家が起家から見て k 席先の人になる） */
export function rotateDraft(d: Draft, k: number): Draft {
  const rot = (s: Seat): Seat => ((s + k + 4) % 4) as Seat;
  const seats = [0, 1, 2, 3].map(() => null) as unknown as Draft['seats'];
  d.seats.forEach((b, s) => {
    seats[rot(s as Seat)] = {
      ...b,
      melds: b.melds.map((m) => ({
        ...m,
        from: m.from === undefined ? undefined : rot(m.from),
        after: typeof m.after === 'object' && m.after ? { ...m.after, seat: rot(m.after.seat) } : m.after,
        ponAfter: typeof m.ponAfter === 'object' && m.ponAfter ? { ...m.ponAfter, seat: rot(m.ponAfter.seat) } : m.ponAfter,
      })),
    };
  });
  const r = d.result;
  const result: DraftResult = r.kind === 'ryukyoku' ? r : r.kind === 'tsumo' ? { ...r, winner: rot(r.winner) } : { ...r, winner: rot(r.winner), from: rot(r.from) };
  return { ...d, seats, result };
}

/** 副露を消したとき、ほかの副露の「鳴かれた牌」の参照を直す */
export function removeMeld(d: Draft, seat: Seat, meld: number): void {
  d.seats[seat].melds.splice(meld, 1);
  const fix = (a: After | undefined): After | undefined => {
    if (!a || typeof a !== 'object' || a.seat !== seat) return a;
    if (a.meld === meld) return null;
    return a.meld > meld ? { seat, meld: a.meld - 1 } : a;
  };
  for (const b of d.seats) for (const m of b.melds) { m.after = fix(m.after) ?? null; if (m.kind === 'kakan') m.ponAfter = fix(m.ponAfter) ?? null; }
}
