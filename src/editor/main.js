import { parseTenhou, toTenhouJson, toTenhouUrl } from '../core/tenhou';
import { nextRound, riichiSeats } from '../core/game';
import tilesCss from './tiles.css?inline';
import styleCss from './style.css?inline';
import { BoardError, seededRandom, effectiveTsumogiri, keepFilled, logToBoard, reconstruct, replayTurns, sortTiles } from '../core/board';
import { kindOf, tileName } from '../core/types';
import { agariScore, FU_STEPS, HAN_STEPS } from '../core/score';
import { missingDrawTurns, diagnose, seatCounts, riverLimits } from '../core/diagnose';
import { callOptions, kanOptions } from './calls.js';
import { currentHand as handOf, handLimitOf, invariantErrors, remainingAt, remainingOf, tileCounts } from '../core/tiles';
import {
  addCall, afterEdit, beforeEdit, boardOf, callFollowUp, deleteRiver as deleteRiverOp, insertRiver, keepsFinal, moveFinalHand,
  removeCall, removeMeld, replaceRiver, usesFinal,
} from './ops.js';
import { SAMPLE_URL, KAN_URL, RINSHAN_URL, CHANKAN_URL } from '../../test/fixtures';
const SAMPLES = [['南三局（チー・立直）', SAMPLE_URL], ['四槓子（ポン・槓）', KAN_URL], ['嶺上開花', RINSHAN_URL], ['槍槓', CHANKAN_URL]];

/**
 * 牌譜エディタを host の中（Shadow DOM）に作る。
 * opts.initial … 局のデータ（me/names/rule/setup/seats/result）。なければ空の局
 * opts.json … この局の保存済みの天鳳JSON（ランダムで補った牌を引き継ぐため）
 * opts.onChange(data) … 入力が変わるたびに呼ぶ（保存はアプリ側）
 * 返り値の API で、今のデータ・天鳳JSON・次の局のデータを取り出せる
 */
export function mountEditor(host, opts = {}) {
let destroyed = false;
const listeners = new AbortController(); // destroy で外す（同じ host に載せ直しても古い処理が残らない）
const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
root.innerHTML = `<style>${tilesCss}${styleCss}</style><div id="app"></div>`;

// ---------- 牌 ----------
const SUIT_CH = ['萬', '筒', '索'];
const HONOR_CH = ['東', '南', '西', '北', '白', '發', '中'];
const NUM_CH = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
const PALETTE = [
  [11, 12, 13, 14, 15, 16, 17, 18, 19, 51],
  [21, 22, 23, 24, 25, 26, 27, 28, 29, 52],
  [31, 32, 33, 34, 35, 36, 37, 38, 39, 53],
  [41, 42, 43, 44, 45, 46, 47],
];
const isRed = (t) => t >= 51 && t <= 53;
const suitOf = (t) => (isRed(t) ? t - 51 : t >= 41 ? 3 : Math.floor(t / 10) - 1);

function tileHTML(t, cls = '', attrs = '') {
  return `<span class="tile t${t} ${cls}" title="${tileName(t)}" ${attrs}><span class="face"></span></span>`;
}
const backHTML = () => '<span class="tile back"><span class="face"></span></span>';

// ---------- 状態 ----------
const KYOKU = ['東一局', '東二局', '東三局', '東四局', '南一局', '南二局', '南三局', '南四局'];
const emptySeat = () => ({ haipai: [], river: [], melds: [], hand: [] });
const STATE_VERSION = 4;
const DATA_KEYS = ['me', 'names', 'rule', 'setup', 'seats', 'result'];
const initial = () => ({
  v: STATE_VERSION,
  me: 0,
  names: ['自分', '下家', '対面', '上家'],
  rule: { disp: '般南喰赤', aka: 1 },
  setup: { kyoku: 0, honba: 0, kyotaku: 0, scores: [25000, 25000, 25000, 25000], doraIndicators: [], uraIndicators: [] },
  seats: [emptySeat(), emptySeat(), emptySeat(), emptySeat()],
  result: { kind: 'none', winner: 0, from: 1, winTile: null, deltas: [0, 0, 0, 0], points: '', yaku: '', reason: '流局' },
  ui: { withDraw: true, otherDraw: false, autoAdvance: true, callWindow: null, pendingDraw: null, handTarget: 'haipai', seat: 0, mode: 'river', nextFlag: 'auto', selected: null, selectedHand: null, selectedMeld: null, riverInsert: null, pendingOwn: [], ankanNext: false, output: null },
});
let state = fromData(opts.initial);
function migrate(st) {
  if (!st) return st;
  if (st.v >= STATE_VERSION) return st;
  const from = st.v ?? 0;
  st.v = STATE_VERSION;
  if (from >= 3) {
    // v4：倒した手牌は画面から消えたので、開始時の手牌がある家の古い値は捨てる
    for (const b of st.seats ?? []) if ((b.haipai ?? []).length === 13) b.hand = [];
    return st;
  }
  for (const b of st.seats ?? []) if ((b.haipai ?? []).length === 13) b.hand = [];
  const r = st.result;
  // 以前の版は結果の初期値が「和了」だった。何も入力していなければ未入力に戻す
  if (r && r.kind === 'agari' && !r.points && !r.yaku && r.deltas.every((d) => Number(d) === 0)) r.kind = 'none';
  for (const b of st.seats ?? []) if (!b.haipai) b.haipai = [];
  if (st.ui) st.ui.handTarget = 'haipai';
  if (st.ui && !st.ui.nextFlag) st.ui.nextFlag = 'auto';
  if (st.ui && st.ui.autoAdvance === undefined) { st.ui.autoAdvance = true; st.ui.withDraw = true; }
  return st;
}
const history = []; // 「戻す」
const future = []; // 「やり直す」

/** アプリ側に渡す・受け取る局のデータ（画面の状態 ui は含めない） */
function fromData(d) {
  const st = initial();
  if (d) for (const k of DATA_KEYS) if (d[k] !== undefined) st[k] = structuredClone(d[k]);
  st.ui.seat = st.me;
  return migrate(st);
}
const toData = (st) => structuredClone(Object.fromEntries(DATA_KEYS.map((k) => [k, st[k]])));
/** 全消去しても残すもの（局・席・名前・ルール・点数は半荘の流れで決まる） */
const keepIdentity = (st) => ({ me: st.me, names: st.names, rule: st.rule, setup: { ...initial().setup, kyoku: st.setup.kyoku, honba: st.setup.honba, kyotaku: st.setup.kyotaku, scores: st.setup.scores } });
const save = () => {};
const changed = () => { if (!destroyed) opts.onChange?.(toData(state)); };
/** later：すぐには描き直さない（文字の入力。描き直すと、次に押したボタンや入力欄が消えて効かなくなる） */
function commit(fn, later = false) {
  history.push(JSON.stringify(state));
  if (history.length > 200) history.shift();
  future.length = 0;
  const before = beforeEdit(state);
  fn(state);
  afterEdit(state, before);
  if (import.meta.env?.DEV) { const e = invariantErrors(buildBoard()); if (e.length) console.error('[editor invariant]', e.join(' / ')); }
  state.ui.output = null;
  state.ui.callSheet = false;
  if (!state.ui.keepClean) state.ui.dirty = true;
  delete state.ui.keepClean;
  const msg = state.ui.flashAfter;
  delete state.ui.flashAfter;
  if (later) renderSoon(); else render();
  changed();
  if (msg) flash(msg);
}
/** 戻す（from = history）・やり直す（from = future） */
function travel(from, to) {
  const next = from.pop();
  if (!next) return;
  to.push(JSON.stringify(state));
  state = JSON.parse(next);
  state.ui.riverMove = null;
  render();
  changed();
}

const dealer = () => state.setup.kyoku % 4;
const rel = (s) => (s - state.me + 4) % 4; // 0=自家 1=下家 2=対面 3=上家
const REL_NAME = ['自家', '下家', '対面', '上家'];
const seatLabel = (s) => `${state.names[s]}${s === dealer() ? '（親）' : ''}`;

// ---------- 残り枚数 ----------
/** 入力途中の牌（副露に選んだ牌・選んだツモ）。卓にはまだ置いていないが、残り枚数からは引く */
const pendingTiles = () => [...state.ui.pendingOwn, ...(state.ui.pendingDraw ? [state.ui.pendingDraw.tile] : [])];
function usedCounts(board = buildBoard()) {
  return tileCounts(board, pendingTiles());
}
const akaOn = () => (state.rule?.aka ?? 1) !== 0;
const remaining = (t, c) => remainingOf(t, c, akaOn());

// ---------- 副露の補助 ----------
function pendingCall(seat) {
  for (let from = 0; from < 4; from++) {
    const river = state.seats[from].river;
    for (let i = 0; i < river.length; i++) {
      if (river[i].calledBy !== seat) continue;
      const done = state.seats[seat].melds.some((m) => m.from === from && m.riverIndex === i);
      if (!done) return { from, riverIndex: i, tile: river[i].tile };
    }
  }
  return null;
}
function meldKind(called, own, from, seat) {
  const ks = [called, ...own].map(kindOf);
  if (own.length === 3 && ks.every((k) => k === ks[0])) return 'daiminkan';
  if (own.length !== 2) return null;
  if (ks.every((k) => k === ks[0])) return 'pon';
  const sorted = [...ks].sort((a, b) => a - b);
  const seq = sorted[0] < 40 && Math.floor(sorted[0] / 10) === Math.floor(sorted[2] / 10)
    && sorted[1] === sorted[0] + 1 && sorted[2] === sorted[0] + 2;
  if (seq && from === (seat + 3) % 4) return 'chi';
  return null;
}

// ---------- 操作 ----------
/**
 * 写真から入れた家の手牌の「?」（終局の手牌が足りない分）を、パレットで選んだ牌で埋める。
 * 副露を消す前の版で、消した副露の牌が手牌に戻らなかったデータもこれで直せる。
 */
function fillFinalHand(t) {
  const seat = state.ui.fillFinal;
  const b = state.seats[seat];
  if (!usesFinal(b) || b.hand.length >= handLimit(seat)) { state.ui.fillFinal = null; return render(); }
  if (paletteRemaining(t) <= 0) return flash(`${tileName(t)}はもう残っていません`);
  commit((st) => {
    const sb = st.seats[seat];
    sb.hand = sortTiles([...sb.hand, t]);
    const left = handLimit(seat) - sb.hand.length;
    if (left <= 0) st.ui.fillFinal = null;
    st.ui.flashAfter = left > 0 ? `${st.names[seat]}の手牌に${tileName(t)}を入れました。あと${left}枚` : `${st.names[seat]}の手牌の「?」はすべて埋まりました`;
  });
}

/** 河の牌を直し終えたら、直す前の手番（と選んであったツモ牌）に戻る */
function backToTurn(ui = state.ui) {
  const tb = ui.turnBack;
  Object.assign(ui, { selected: null, riverInsert: null, riverMove: null, moreRiver: false, turnBack: null });
  if (tb) { ui.seat = tb.seat; ui.pendingDraw = tb.pendingDraw; }
}
/** 河に1枚置いたあと：鳴きを受け付けて、次の家へ進む */
function nextTurn(st, seat) {
  st.ui.selected = null;
  st.ui.callWindow = { from: seat, idx: st.seats[seat].river.length - 1 };
  st.ui.seat = (seat + 1) % 4;
}
/** 河と副露からたどった、次に打つ家。手番の順に並んでいない局や、結果まで入っている局なら null */
function turnSeat() {
  if (!state.ui.autoAdvance || state.result.kind !== 'none') return null;
  const steps = replayTurns(buildBoard(), false);
  const cuts = steps.filter((x) => x.kind === 'discard').length;
  if (cuts !== state.seats.reduce((n, b) => n + b.river.length, 0)) return null;
  const last = steps.at(-1);
  if (!last) return dealer();
  return last.kind === 'discard' ? (last.seat + 1) % 4 : last.seat;
}
/** 河だけ記録する家で、先にツモ牌を選ぶ入力か（手牌のある家は cutMode） */
const drawFirst = (seat) => state.ui.otherDraw && expectsDraw(seat);

function tapPalette(t) {
  if (state.ui.fillFinal != null) return fillFinalHand(t);
  // 河の牌を直していた途中でも、差し替えなどでなければ、元の手番の続きとして置く
  if (state.ui.mode === 'river' && state.ui.turnBack && !state.ui.riverInsert) backToTurn();
  const c = usedCounts();
  if (paletteRemaining(t) <= 0) return flash(`${tileName(t)}はもう残っていません`);
  const { seat, mode } = state.ui;
  if (mode === 'hand' && !state.ui.selectedHand) {
    const target = editsFinal(seat) ? 'hand' : 'haipai';
    const limit = target === 'haipai' ? 13 : handLimit(seat);
    if (handArr(seat).length >= limit) {
      const n = state.seats[seat].melds.filter((m) => m.kind !== 'kakan').length;
      return flash(target === 'haipai' ? '手牌（開始時）は13枚までです。差し替えるときは牌をタップしてから選んでください'
        : `終局の手牌は${limit}枚までです${n ? `（副露${n}つ）` : ''}。差し替えるときは牌をタップしてから選んでください`);
    }
  }
  if (mode === 'river' && state.ui.riverInsert !== 'replace' && state.ui.riverInsert !== 'draw' && !cutMode(seat)) {
    const ng = riverFullError(seat);
    if (ng) return flash(ng);
  }
  if ((mode === 'dora' || mode === 'ura') && (mode === 'dora' ? state.setup.doraIndicators : state.setup.uraIndicators).length >= 5) {
    return flash(`${mode === 'dora' ? 'ドラ' : '裏ドラ'}表示牌は5枚までです`);
  }
  commit((st) => {
    const b = st.seats[seat];
    if (mode === 'river') {
      const sel = st.ui.selected;
      if ((st.ui.riverInsert === 'replace' || st.ui.riverInsert === 'before') && sel && sel.seat === seat) {
        if (st.ui.riverInsert === 'replace') replaceRiver(st, seat, sel.idx, t);
        else insertRiver(st, seat, sel.idx, { tile: t, tsumogiri: (st.ui.nextFlag === 'tsumogiri' ? true : st.ui.nextFlag === 'tedashi' ? false : undefined) });
        st.ui.riverInsert = null;
        return;
      }
      if (st.ui.riverInsert === 'draw' && sel && sel.seat === seat) {
        b.river[sel.idx].draw = t;
        st.ui.riverInsert = null;
        // 「?」を埋めている途中なら、続けて次の抜けへ
        if (st.ui.fillingUnknown) {
          const next = missingDrawTurns(buildBoard())[seat].river[0];
          if (next !== undefined) {
            st.ui.selected = { seat, idx: next }; st.ui.riverInsert = 'draw';
            st.ui.flashAfter = `次は${st.names[seat]}の${next + 1}打目の前にツモった牌を選んでください`;
          } else {
            st.ui.fillingUnknown = false; st.ui.selected = null;
            st.ui.flashAfter = `${st.names[seat]}の「?」はすべて埋まりました`;
          }
        }
        return;
      }
      const afterRiichi = b.river.some((r) => r.riichi);
      // 手牌から切る入力：パレットはツモ牌だけを決める（選び直しもパレットで）。切る牌は手牌をタップ
      if (cutMode(seat)) {
        if (!expectsDraw(seat)) { st.ui.flashAfter = '鳴いた直後なのでツモはありません。手牌から切る牌をタップしてください'; return; }
        st.ui.pendingDraw = { seat, tile: t };
        st.ui.callWindow = null; // ツモった時点で、前の打牌への鳴きはなし
        st.ui.pick = null;
        return;
      }
      st.ui.callWindow = null;
      // ふつうは1回のタップで捨て牌。「手牌のない家もツモを入れる」なら、1回目がツモ牌、2回目が捨て牌
      if (!st.ui.pendingDraw && drawFirst(seat)) {
        st.ui.pendingDraw = { seat, tile: t };
        return;
      }
      const pd = st.ui.pendingDraw && st.ui.pendingDraw.seat === seat ? st.ui.pendingDraw.tile : undefined;
      // 鳴いた直後はツモがないので手出し
      const flag = afterRiichi ? true : pd !== undefined ? undefined : !expectsDraw(seat) ? false : (st.ui.nextFlag === 'tsumogiri' ? true : st.ui.nextFlag === 'tedashi' ? false : undefined);
      const rt = { tile: t, tsumogiri: flag };
      if (pd !== undefined) rt.draw = pd;
      if (st.ui.riichiNext && !afterRiichi) rt.riichi = true;
      b.river.push(rt);
      st.ui.pendingDraw = null; st.ui.riichiNext = false;
      if (st.ui.autoAdvance) nextTurn(st, seat);
      else st.ui.selected = { seat, idx: b.river.length - 1 };
    } else if (mode === 'hand') {
      const key = editsFinal(seat) ? 'hand' : 'haipai';
      const arr = b[key] ?? [];
      const sh = st.ui.selectedHand;
      if (sh && sh.seat === seat && arr[sh.idx] !== undefined) {
        const next = [...arr];
        next[sh.idx] = t;
        b[key] = sortTiles(next);
        st.ui.selectedHand = null;
        return;
      }
      b[key] = sortTiles([...arr, t]);
    } else if (mode === 'meld' && st.ui.extFrom != null && !st.ui.meldTarget) {
      // 鳴かれて河から消えた牌：鳴かれた家の河に足して、それを鳴く牌にする（位置は「鳴いた後に切った牌」で合わせる）
      const from = st.ui.extFrom;
      st.seats[from].river.push({ tile: t, tsumogiri: false });
      st.ui.meldTarget = { from, idx: st.seats[from].river.length - 1 };
      st.ui.extFrom = null; st.ui.afterPick = null;
      st.ui.flashAfter = `${st.names[from]}の河に${tileName(t)}を足しました。手牌から使う牌を選び、鳴いた後に切った牌を自分の河からタップしてください`;
      return;
    } else if (mode === 'meld') {
      if (st.ui.riverInsert !== 'kandraw' && (b.haipai ?? []).length === 13 && !st.ui.ankanNext) {
        st.ui.flashAfter = '副露に使う牌は、手牌からタップしてください';
        return;
      }
      if (st.ui.riverInsert === 'kandraw' && st.ui.selectedMeld) {
        const m = st.seats[st.ui.selectedMeld.seat].melds[st.ui.selectedMeld.idx];
        if (m) m.draw = t;
        st.ui.riverInsert = null;
        return;
      }
      if (st.ui.ankanNext) {
        const k = kindOf(t);
        const red = k % 10 === 5 && k < 40 ? 51 + Math.floor(k / 10) - 1 : null;
        const useRed = red && remaining(red, c) > 0;
        const tiles = useRed ? [k, k, k, red] : [k, k, k, k];
        const m = { kind: 'ankan', tiles, afterOwnDiscard: b.river.length };
        if (st.ui.pendingDraw && st.ui.pendingDraw.seat === seat) { m.draw = st.ui.pendingDraw.tile; st.ui.pendingDraw = null; }
        b.melds.push(m);
        st.ui.ankanNext = false;
      } else if (st.ui.meldTarget || pendingCall(seat)) {
        st.ui.pendingOwn.push(t);
      }
    } else if (mode === 'dora') {
      st.setup.doraIndicators.push(t);
    } else if (mode === 'ura') {
      st.setup.uraIndicators.push(t);
    } else if (mode === 'win') {
      st.result.winTile = t;
    }
  });
}

/** 倒した手牌の上限：13枚から副露1つにつき3枚減る（加槓は数えない）。自摸の和了牌は別枠 */
/** この家の次の打牌の前にツモがあるか（鳴いた直後はない。大明槓のあとは嶺上牌がある） */
function expectsDraw(seat) {
  try {
    const steps = replayTurns(buildBoard(), false).filter((st) => st.seat === seat);
    const last = steps.at(-1);
    return !(last && last.kind === 'call' && last.meld.kind !== 'daiminkan');
  } catch { return true; }
}

/** 河の牌を消す。後ろの牌を鳴いた副露の位置も詰める */
/**
 * 河の牌を消す。鳴かれた牌なら、その鳴き（副露と、鳴いた家が続けて切った牌）も一緒に取り消す。
 * 後ろの牌を指している副露・槓の位置もずらし、消した牌を指していた画面の状態も外す。
 */
function deleteRiver(st, seat, idx) {
  deleteRiverOp(st, seat, idx);
  clearStaleUi(st);
}

/** 河や副露の位置を指したままの画面の状態（鳴きの候補・選択中の牌など）を外す */
function clearStaleUi(st) {
  Object.assign(st.ui, { selected: null, selectedMeld: null, callWindow: null, meldPending: null, meldTarget: null, pick: null, pendingOwn: [], riverInsert: null, afterPick: null, extFrom: null, riverMove: null });
}

/**
 * 手牌の欄の「この家の手牌をすべて消す」。写真から入れた家では、開始時の手牌だけ消すか、
 * 写真の手牌・副露もまとめて消すかを選べる（開始時の手牌が0枚でも写真の手牌があれば出す）
 */
function clearHandHTML(seat) {
  const b = state.seats[seat];
  const n = (b.haipai ?? []).length;
  const photo = keepsFinal(b);
  if (n === 0 && !photo) return '';
  if (state.ui.confirmClearHaipai !== seat) return `<div class="seg"><button data-act="clearhaipai">この家の手牌をすべて消す</button></div>`;
  const no = '<button data-act="clearhaipai" data-v="no">やめる</button>';
  if (!photo) {
    return `<div class="seg"><small>${state.names[seat]}の開始時の手牌${n}枚${b.melds.length ? `と副露${b.melds.length}つ` : ''}をすべて消します（河はそのまま）</small><button class="danger" data-act="clearhaipai" data-v="yes">すべて消す</button>${no}</div>`;
  }
  const melds = b.melds.length ? `・副露${b.melds.length}つ` : '';
  return `<div class="seg"><small>${state.names[seat]}は写真から入れた家です。手前に出ている手牌は写真から読み取った終局の手牌${b.hand.length}枚${melds}です。どこまで消すか選んでください（河はそのまま）</small>
    ${n > 0 ? `<button data-act="clearhaipai" data-v="yes">開始時の手牌${n}枚だけ消す</button>` : ''}
    <button class="danger" data-act="clearhaipai" data-v="all">写真の手牌${melds}も含めてすべて消す</button>${no}</div>`;
}

/** 手牌の欄で編集するもの：開始時の手牌か、終局の手牌（写真から入れた家だけ選べる） */
const editsFinal = (seat) => state.ui.handTarget === 'hand' && keepsFinal(state.seats[seat]);
function handArrOf(st, seat) {
  const b = st.seats[seat];
  if (st.ui.handTarget === 'hand' && keepsFinal(b)) return b.hand;
  b.haipai ??= []; return b.haipai;
}
function handArr(seat) {
  const b = state.seats[seat];
  return (editsFinal(seat) ? b.hand : b.haipai) ?? [];
}
/** 手の中にない牌を切った分だけ、手牌が多く残っている枚数（開始時の手牌がある家だけ） */
function handOver(seat) {
  if (!hasStartHand(seat)) return 0;
  const sh = shownHand(seat);
  if (sh.kind !== 'current') return 0;
  return Math.max(0, sh.tiles.length - handLimit(seat));
}
const handLimit = (seat) => handLimitOf(state.seats[seat]);

/** その家に視点を移して、指定した場所の編集に入る（牌を消したりはしない） */
function focus(seat, mode, extra = {}) {
  state.ui.seat = seat;
  state.ui.mode = mode;
  state.ui.fillFinal = null;
  if (!keepsFinal(state.seats[seat])) state.ui.handTarget = 'haipai';
  state.ui.pendingOwn = [];
  state.ui.ankanNext = false;
  state.ui.riverInsert = null;
  state.ui.selectedHand = null;
  state.ui.selectedMeld = null;
  state.ui.pick = null;
  state.ui.meldTarget = null;
  state.ui.meldPending = null;
  Object.assign(state.ui, { turnBack: null, callSheet: false, moreRiver: false, riichiNext: false }); // 立直の指定は、別の家に持ち越さない
  if (state.ui.pendingDraw && state.ui.pendingDraw.seat !== seat) state.ui.pendingDraw = null;
  if (mode !== 'river') state.ui.selected = null;
  Object.assign(state.ui, extra);
render();
}

function confirmMeld() {
  const seat = state.ui.seat;
  const pc = pendingCall(seat);
  if (!pc) return;
  const own = state.ui.pendingOwn;
  const kind = meldKind(pc.tile, own, pc.from, seat);
  if (!kind) return flash('チー（上家から・順子）、ポン（2枚）、大明槓（3枚）のどれにもならない組み合わせです');
  commit((st) => {
    st.seats[seat].melds.push({ kind, from: pc.from, riverIndex: pc.riverIndex, called: pc.tile, own: [...own] });
    st.ui.pendingOwn = [];
  });
}

let flashMsg = '';
function flash(msg) { flashMsg = msg; if (activeField()) renderSoon(); else render(); setTimeout(() => { if (destroyed) return; flashMsg = ''; renderSoon(); }, 2600); }

// 描き直しを待つ：入力欄に入力している間と、画面を押している間は、押した相手が消えないように後で描き直す
let renderWaiting = false;
let pressing = false;
let pressTimer;
const isField = (el) => !!el?.matches?.('input, textarea:not([readonly]), select');
const activeField = () => (isField(root.activeElement) ? root.activeElement : null);
function renderSoon() {
  if (pressing || activeField()) renderWaiting = true;
  else render();
}
const settle = () => { if (!destroyed && renderWaiting && !pressing && !activeField()) render(); };
/** 入力欄の値を局のデータに入れる（変わっていなければ何もしない） */
function commitField(el, later) {
  const path = el.dataset.bind.split('.');
  const value = el.type === 'number' || el.tagName === 'SELECT' ? Number(el.value) : el.value;
  const last = path.pop();
  const holder = (st) => path.reduce((o, k) => o[k], st);
  if (holder(state)[last] === value) return;
  commit((st) => { holder(st)[last] = value; }, later);
}
/** 入力の途中で、まだ確定（change）していない欄 */
let typing = null;
function flushTyping() {
  const el = typing;
  typing = null;
  if (el) commitField(el, true);
}

const buildBoard = () => boardOf(state);

/** 種を変えて2回組み、配牌かツモが変わる家＝ランダムで補った家 */
function randomizedSeatsOf(board) {
  const a = reconstruct(board, { random: seededRandom(1) }, state.names);
  const b = reconstruct(board, { random: seededRandom(2) }, state.names);
  const key = (log, s) => JSON.stringify([log.seats[s].haipai, log.seats[s].take]);
  return [0, 1, 2, 3].filter((s) => key(a, s) !== key(b, s));
}

/** 最後に組んだ牌譜。補った牌を、次に組むときも使う */
let lastLog = null;
try { if (opts.json) lastLog = parseTenhou(JSON.stringify(opts.json)); } catch { /* 読めない形なら引き継がない */ }
/** 牌譜を組む。前に補った牌はなるべく残す（fresh なら、すべて補い直す） */
function compose(board, fresh = false) {
  let log = null;
  if (lastLog && !fresh) {
    try { log = reconstruct(keepFilled(board, lastLog), {}, state.names); } catch { /* 引き継いで組めなければ補い直す */ }
  }
  lastLog = log ?? reconstruct(board, {}, state.names);
  return lastLog;
}

function runReconstruct() {
  try {
    const board = buildBoard();
    const log = compose(board, !!state.ui.output?.ok); // 続けてもう一度押したときは、補い方を変える
    // 種を変えて2回組み、違いが出れば「未入力の所をランダムで補った」と分かる
    const randomizedSeats = randomizedSeatsOf(board);
    state.ui.output = { ok: true, url: toTenhouUrl(log), json: toTenhouJson(log), randomized: randomizedSeats.length > 0, randomizedSeats, haipai: log.seats.map((s) => s.haipai) };
  } catch (e) {
    const named = e instanceof BoardError && e.seat !== undefined && !e.message.startsWith(state.names[e.seat]);
    state.ui.output = { ok: false, message: (named ? `${state.names[e.seat]}：` : '') + e.message, seat: e.seat };
  }
render();
  if (state.ui.output?.ok) opts.onOutput?.();
  root.getElementById('output')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function loadSample(url) {
  const log = parseTenhou(url);
  const b = logToBoard(log, { haipai: true, draws: true });
  const raw = log.result.raw;
  commit((st) => {
    Object.assign(st, initial());
    st.me = Math.max(0, log.meta.names.indexOf('私'));
    st.names = [...log.meta.names];
    st.rule = { ...log.meta.rule };
    st.setup = structuredClone(b.setup);
    st.seats = structuredClone(b.seats).map((x) => ({ ...x, hand: [] })); // 倒した手牌は使わない（開始時の手牌と毎巡のツモで決まる）
    st.result = {
      kind: 'agari', winner: raw[2][0], from: raw[2][1], winTile: b.winTile ?? null,
      deltas: raw[1], points: raw[2][3], yaku: raw[2].slice(4).join('\n'), reason: '流局',
    };
    st.ui.seat = st.me;
  });
}

// ---------- 局の要約（アプリ側の一覧・保存で使う） ----------
const roundLabel = (setup) => `${KYOKU[setup.kyoku]}${setup.honba ? ` ${setup.honba}本場` : ''}`;
function resultSummary(st) {
  const r = st.result;
  if (r.kind === 'agari') return `${st.names[r.winner]}の${Number(r.winner) === Number(r.from) ? 'ツモ' : `ロン（${st.names[r.from]}）`}${r.points ? ` ${r.points}` : ''}`;
  if (r.kind === 'ryukyoku') return r.reason || '流局';
  return '結果未入力';
}

// ---------- 描画：卓 ----------
const WIND = ['東', '南', '西', '北'];
const SEAT_ROT = [0, -90, 180, 90]; // 自家・下家・対面・上家の向き（卓の中心まわり）
const windOf = (s) => WIND[(s - dealer() + 4) % 4];
// 卓は回さない（いつも自分が手前）。1打ごとに次の家へ進むので、回すと目で追えない。入力中の家の手牌は操作欄に大きく出す

function issuesFor(seat, area) {
  return currentIssues.filter((i) => i.seat === seat && (!area || i.area === area));
}

/** 鳴いた直後に切った牌（チー・ポンのあとの手出し）の河の位置。家ごとの Set */
function afterCallDiscards(chiPonOnly = false) {
  const out = [new Set(), new Set(), new Set(), new Set()];
  let steps;
  try { steps = replayTurns(buildBoard(), false); } catch { return out; }
  // 0：なし／1：鳴いた直後（次の打牌に印）／2：明槓の直後（嶺上牌をツモってから切る打牌に印）
  const called = [0, 0, 0, 0];
  for (const x of steps) {
    if (x.kind === 'call') called[x.seat] = x.meld.kind === 'daiminkan' ? (chiPonOnly ? 0 : 2) : 1;
    else if (x.kind === 'draw') called[x.seat] = called[x.seat] === 2 ? 1 : 0;
    else if (x.kind === 'kan') { /* 明槓の後の加槓・暗槓：嶺上牌をツモった後の打牌まで印を持ち越す */ if (called[x.seat]) called[x.seat] = 2; }
    else if (x.kind === 'discard') { if (called[x.seat] === 1) out[x.seat].add(x.river); called[x.seat] = 0; }
  }
  return out;
}
let afterCallCache = null;
function riverRows(s) {
  const b = state.seats[s];
  const sel = state.ui.selected;
  const afterCall = (afterCallCache ??= afterCallDiscards())[s];
  const tg0 = state.ui.meldTarget;
  const afterTarget = tg0 && state.ui.mode === 'meld' && state.ui.seat === s && canRetro(s) && (state.seats[tg0.from].river[tg0.idx]?.calledBy ?? s) === s
    ? (state.ui.afterPick != null ? { idx: state.ui.afterPick } : afterCallIndex(s, tg0.from, tg0.idx)) : null;
  const bad = new Map(issuesFor(s, 'river').map((i) => [i.index, i.message]));
  const cells = b.river.map((r, i) => {
    const cls = [
      effectiveTsumogiri(r) === true ? 'tg' : effectiveTsumogiri(r) === undefined ? 'unk' : '',
      r.draw !== undefined ? 'hasdraw' : '',
      r.riichi ? 'yoko' : '',
      r.calledBy !== undefined ? 'called' : '',
      afterCall.has(i) ? 'aftercall' : '',
      sel && sel.seat === s && sel.idx === i ? 'sel' : '',
      bad.has(i) ? 'bad' : '',
      state.ui.meldTarget && state.ui.meldTarget.from === s && state.ui.meldTarget.idx === i ? 'target' : '',
      afterTarget && afterTarget.idx === i ? 'nextaftercall' : '',
    ].join(' ');
    return tileHTML(r.tile, cls, `data-act="river" data-seat="${s}" data-idx="${i}"`);
  });
  // 次に置く位置（入力中の家）と、足りない位置（エラー）
  const n = b.river.length;
  if (bad.has(n)) cells.push(`<span class="tile ghost bad" data-act="zone" data-zone="river" data-seat="${s}"><span class="face">?</span></span>`);
  else if (state.ui.seat === s && state.ui.mode === 'river') {
    const label = !(state.ui.pendingDraw && state.ui.pendingDraw.seat === s) && (cutMode(s) ? expectsDraw(s) : drawFirst(s)) ? 'ツモ' : '打';
    cells.push(`<span class="tile ghost ${label.length > 1 ? 'small' : ''}"><span class="face">${label}</span></span>`);
  }
  if (cells.length === 0) return `<div class="rrow"><span class="placeholder">河</span></div>`;
  const rows = [];
  for (let i = 0; i < cells.length; i += 6) rows.push(`<div class="rrow">${cells.slice(i, i + 6).join('')}</div>`);
  return rows.join('');
}

/** 鳴いた牌を、鳴いた相手の方向に横向きで置く（上家=左、対面=中、下家=右） */
function meldTiles(m, s, idx) {
  const b = state.seats[s];
  if (m.kind === 'ankan') {
    return `${backHTML()}${tileHTML(m.tiles[1])}${tileHTML(m.tiles[2])}${backHTML()}`;
  }
  const kakan = b.melds.find((x) => x.kind === 'kakan' && x.ponIndex === idx);
  const called = kakan
    ? `<span class="stack">${tileHTML(kakan.added, 'yoko')}${tileHTML(m.called, 'yoko')}</span>`
    : tileHTML(m.called, 'yoko');
  const own = m.own.map((t) => tileHTML(t));
  const relFrom = (m.from - s + 4) % 4; // 3=上家 2=対面 1=下家
  const pos = relFrom === 3 ? 0 : relFrom === 2 ? 1 : own.length;
  own.splice(pos, 0, called);
  return own.join('');
}

/** 今の手牌（ツモ待ちの牌は含めない）と、分からない牌の数。数え方は core/tiles.ts の currentHand */
const currentHand = (seat) => handOf(buildBoard().seats[seat]);
let uiOptions = []; // 鳴き・槓ボタンの中身（描画のたびに作り直す）
const KIND_NAME = { chi: 'チー', pon: 'ポン', daiminkan: '明槓', ankan: '暗槓', kakan: '加槓' };

/** 切った直後の鳴きボタン */
function callPanelHTML() {
  const cw = state.ui.callWindow;
  if (!cw) return '';
  if (cw.kakan !== undefined) {
    const rows = [1, 2, 3].map((k) => (cw.from + k) % 4).map((y) => {
      uiOptions.push({ kind: 'ron', seat: y });
      return `<button data-act="call" data-v="${uiOptions.length - 1}" class="ron">${state.names[y]}がロン（槍槓）</button>`;
    });
    return `<div class="callbox"><div class="seg"><small>${state.names[cw.from]}の加槓 ${tileHTML(cw.kakan, 'mini')} を槍槓するなら：</small></div><div class="seg">${rows.join('')}</div>
      <div class="seg"><small>なければ、パレットで嶺上牌を選ぶ</small></div></div>`;
  }
  return '';
}

/** 切った直後の牌を、席 y が鳴ける形。手牌のある家は今の手牌から、ない家は残っている牌から作る */
function quickCalls(y) {
  const cw = state.ui.callWindow;
  const t = state.seats[cw.from].river[cw.idx].tile;
  let pool;
  if (hasStartHand(y)) pool = currentHand(y).tiles;
  else {
    const c = usedCounts();
    pool = PALETTE.flat().filter((x) => suitOf(x) === suitOf(t)).flatMap((x) => Array(Math.max(0, Math.min(3, remaining(x, c)))).fill(x));
  }
  return callOptions(pool, t, y, cw.from).map((o) => ({ ...o, seat: y, from: cw.from, idx: cw.idx }));
}
const optionButton = (o, label) => { uiOptions.push(o); return `<button data-act="quickcall" data-v="${uiOptions.length - 1}">${label}</button>`; };
const CALL_NAME = { chi: 'チー', pon: 'ポン', daiminkan: 'カン' };
/** 切った直後の牌（まだ誰にも鳴かれていないもの） */
function lastCut() {
  const cw = state.ui.callWindow;
  const r = cw && cw.kakan === undefined ? state.seats[cw.from].river[cw.idx] : null;
  return r && r.calledBy === undefined ? r : null;
}
/** 操作欄の上の段：いま切った牌。ツモ切りの印と、鳴き・ロン */
function lastCutHTML() {
  const r = lastCut();
  if (!r) return callPanelHTML() || '<div class="prw"><small class="tx">河の牌を押すと、直す・消すができます</small></div>';
  const { from, idx } = state.ui.callWindow;
  const mine = from === state.me || !hasStartHand(state.me) ? [] : quickCalls(state.me);
  const quick = ['chi', 'pon', 'daiminkan'].map((k) => {
    const list = mine.filter((o) => o.kind === k);
    return list.length === 1 ? optionButton(list[0], CALL_NAME[k]) : list.length ? `<button data-act="callsheet">${CALL_NAME[k]}</button>` : '';
  }).join('');
  // 鳴いた直後の打牌と、ツモ牌を入れてある打牌には、ツモ切りの印を出さない
  const tg = r.draw === undefined && !afterCallDiscards(true)[from].has(idx);
  return `<div class="prw">${tileHTML(r.tile, 'mini')}<span class="tx"><small>いま切った牌</small>${state.names[from]}</span>
    ${tg ? `<button data-act="lasttg" class="${r.tsumogiri === true ? 'on' : ''}">ツモ切り</button>` : ''}${quick}
    <button data-act="callsheet">${quick ? 'ほかの家' : '鳴き・ロン'}</button></div>`;
}
/** どの家がどう鳴いたか・ロンしたかを選ぶ欄 */
function callSheetHTML() {
  const r = state.ui.callSheet && state.ui.mode === 'river' ? lastCut() : null;
  if (!r) return '';
  const { from } = state.ui.callWindow;
  const rows = [1, 2, 3].map((k) => (from + k) % 4).map((y) => {
    uiOptions.push({ kind: 'ron', seat: y });
    const ron = `<button data-act="call" data-v="${uiOptions.length - 1}" class="ron">ロン</button>`;
    const opts = quickCalls(y);
    const btns = opts.map((o) => {
      const plain = opts.filter((x) => x.kind === o.kind).length === 1 && o.kind !== 'chi';
      return optionButton(o, `${CALL_NAME[o.kind]}${plain ? '' : ` ${o.own.map((t) => tileHTML(t, 'mini')).join('')}`}`);
    }).join('');
    return `<div class="cs"><b>${state.names[y]}</b><div>${ron}${btns}</div></div>`;
  }).join('');
  return `<div class="sheet"><div class="prw">${tileHTML(r.tile, 'mini')}<b class="tx">${state.names[from]}の牌を鳴いた・ロンした家</b><button data-act="callsheet">閉じる</button></div>${rows}</div>`;
}
/** 操作欄の下の段：これからすること */
function turnHTML(seat) {
  const pending = state.ui.pendingDraw && state.ui.pendingDraw.seat === seat ? state.ui.pendingDraw.tile : null;
  const cutting = cutMode(seat);
  const row = (text, btns = '') => `<div class="prw"><span class="tx"><b>${state.names[seat]}の番</b><small>${text}</small></span>${btns}</div>`;
  const riichi = state.seats[seat].river.some((r) => r.riichi) ? '' : `<button data-act="riichinext" class="${state.ui.riichiNext ? 'on' : ''}">立直</button>`;
  if (cutting && pending) {
    const kans = kanOptions([...currentHand(seat).tiles, pending], state.seats[seat].melds);
    if (kans.length === 1) uiOptions.push(kans[0]);
    const kan = kans.length === 1 ? `<button data-act="kan" data-v="${uiOptions.length - 1}">カン</button>` : kans.length ? '<button data-act="mode" data-v="meld">カン</button>' : '';
    return row('切る牌を手牌から押す', `${riichi}${kan}<button data-act="tsumoagari">和了</button><button data-act="canceldraw">取消</button><button data-act="tsumokiri" class="primary">ツモ切り</button>`);
  }
  if (cutting) return expectsDraw(seat) ? row('ツモった牌を下から選ぶ') : row('切る牌を手牌から押す', riichi);
  if (pending) return row('捨てた牌を下から選ぶ', `${riichi}<button data-act="canceldraw">取消</button><button data-act="tgdraw" class="primary">ツモ切り</button>`);
  return drawFirst(seat) ? row('ツモった牌を下から選ぶ') : row('捨てた牌を下から1回押す', riichi);
}
/** 河の牌を選んでいるときの操作欄：その牌を直す */
function riverEditHTML(r, sel) {
  const ins = state.ui.riverInsert;
  const mv = state.ui.riverMove?.kind;
  const tg = (v, now, label) => `<button data-act="settg" data-v="${v}" class="${now ? 'on' : ''}">${label}</button>`;
  const hint = ins === 'draw' ? 'この牌の前にツモった牌を、下から選ぶ' : ins === 'before' ? 'この前に入れる牌を、下から選ぶ' : ins ? '正しい牌を、下から選ぶ'
    : mv === 'move' ? '置きたい巡目の牌を押す（間の牌は1つずつずれます）' : mv ? '入れ替える相手の牌を押す' : '';
  const by = r.calledBy;
  const meld = by === undefined ? null : state.seats[by].melds.find((x) => x.from === sel.seat && x.riverIndex === sel.idx);
  return `<div class="prw">${tileHTML(r.tile, 'mini')}<span class="tx">${state.names[sel.seat]}<small>${sel.idx + 1}打目</small></span>
      ${tg('0', r.tsumogiri === false, '手出し')}${tg('1', r.tsumogiri === true, 'ツモ切り')}${tg('u', r.tsumogiri === undefined, '不明')}</div>
    <div class="prw"><button data-act="riichi" class="${r.riichi ? 'on' : ''}">立直</button><button data-act="rinsert" data-v="replace" class="${ins === 'replace' ? 'on' : ''}">差し替え</button>
      <button data-act="delriver">削除</button><button data-act="moreriver" class="${state.ui.moreRiver ? 'on' : ''}" aria-expanded="${!!state.ui.moreRiver}">ほか</button><span class="tx"></span><button data-act="closesel">閉じる</button></div>
    ${state.ui.moreRiver ? `<div class="prw wrap"><small>この手番のツモ：${r.draw !== undefined ? '' : '未入力'}</small>${r.draw !== undefined ? tileHTML(r.draw, 'mini') : ''}
      <button data-act="rinsert" data-v="draw" class="${ins === 'draw' ? 'on' : ''}">${r.draw !== undefined ? 'ツモを変える' : 'ツモを入れる'}</button>${r.draw !== undefined ? '<button data-act="deldraw">ツモを消す</button>' : ''}
      <button data-act="rinsert" data-v="before" class="${ins === 'before' ? 'on' : ''}">この前に1枚入れる</button>
      <button data-act="rmove" data-v="move" class="${mv === 'move' ? 'on' : ''}">別の巡目へ動かす</button><button data-act="rmove" data-v="swap" class="${mv === 'swap' ? 'on' : ''}">別の牌と入れ替える</button></div>` : ''}
    ${by !== undefined ? `<div class="prw"><small class="tx">${state.names[by]}が${meld ? KIND_NAME[meld.kind] : '鳴'}した牌</small><button data-act="unmeld">この副露を取り消す</button></div>` : ''}
    ${hint ? `<p class="padhint">${hint}</p>` : ''}`;
}
/** 操作欄に大きく出す手牌：入力中の家。手牌のない家の番なら、自分の手牌を見せるだけ */
function bigHandHTML() {
  const { seat, mode } = state.ui;
  const has = (s) => (state.seats[s].haipai ?? []).length + state.seats[s].hand.length + state.seats[s].melds.length > 0;
  const s = mode === 'win' ? Number(state.result.winner) : mode === 'dora' || mode === 'ura' || (mode === 'river' && !has(seat)) ? state.me : seat;
  if (!has(s) && mode !== 'hand' && mode !== 'meld') return `<div class="bighand"><button data-act="handme">${state.names[state.me]}の手牌を入れる（13枚）</button></div>`;
  const b = state.seats[s];
  const shown = shownHand(s);
  // 1枚の幅は、並ぶ枚数（副露は横向きの牌の分だけ広い）から決める
  const melds = mode === 'hand' && shown.kind === 'haipai' ? 0 : b.melds.filter((m) => m.kind !== 'kakan').length;
  const n = Math.max(14.6, shown.tiles.length + (shown.unknown ?? 0) + 2 + melds * 3.9 + (state.ui.meldPending ? 4 : 0));
  const live = mode === 'win' || (s === seat && mode !== 'dora' && mode !== 'ura');
  return `<div class="bighand ${live ? '' : 'off'}" style="--n:${n.toFixed(1)}">${handRow(s)}</div>`;
}

/**
 * 副露の入力：①相手の河から鳴く牌をタップ → ②自分の手牌から使う牌をタップ → ③確定。
 * 相手の河を選ばずに手牌（とツモ牌）だけを選べば、暗槓・加槓。
 */
function meldPanelHTML(seat) {
  const hasHaipai = (state.seats[seat].haipai ?? []).length === 13;
  const retroOk = canRetro(seat);
  const tg = state.ui.meldTarget;
  const target = tg ? state.seats[tg.from].river[tg.idx] : undefined;
  const pick = state.ui.pick && state.ui.pick.seat === seat ? state.ui.pick.keys : [];
  const own = hasHaipai ? pickTiles(seat, pick) : state.ui.pendingOwn;
  const step = (n, done, text) => `<div class="seg step ${done ? 'done' : ''}"><span class="no">${n}</span> ${text}</div>`;
  let confirm = '';
  if (target && own.length > 0) {
    const valid = (hasHaipai ? callOptions(own, target.tile, seat, tg.from) : callOptions(own, target.tile, seat, tg.from))
      .filter((o) => sameTiles(o.own, own));
    confirm = valid.map((o) => { uiOptions.push({ ...o, seat, from: tg.from, idx: tg.idx }); return `<button class="primary" data-act="meldconfirm" data-v="${uiOptions.length - 1}">${KIND_NAME[o.kind]}で確定</button>`; }).join('')
      || `<small>${own.length < 2 ? 'もう1枚選ぶ' : 'この組み合わせでは鳴けない（チーは上家からだけ）'}</small>`;
  } else if (!target && own.length > 0 && state.ui.pendingDraw && state.ui.pendingDraw.seat === seat) {
    const valid = kanOptions([...currentHand(seat).tiles, state.ui.pendingDraw.tile], state.seats[seat].melds)
      .filter((o) => sameTiles(o.kind === 'ankan' ? o.tiles : [o.added], own));
    confirm = valid.map((o) => { uiOptions.push(o); return `<button class="primary" data-act="kan" data-v="${uiOptions.length - 1}">${KIND_NAME[o.kind]}で確定</button>`; }).join('')
      || '<small>暗槓は4枚、加槓はポンした牌の4枚目を選ぶ</small>';
  }
  // 入れ済みの鳴きを選び直したとき：使う牌はそのままで、鳴いた後の打牌（と鳴かれた牌の位置）だけ直せる
  if (target && retroOk && target.calledBy === seat && own.length === 0) {
    const m = state.seats[seat].melds.find((x) => x.from === tg.from && x.riverIndex === tg.idx && (x.kind === 'chi' || x.kind === 'pon' || x.kind === 'daiminkan'));
    if (m) { uiOptions.push({ kind: m.kind, own: [...m.own], seat, from: tg.from, idx: tg.idx, keep: true }); confirm = `<button class="primary" data-act="meldconfirm" data-v="${uiOptions.length - 1}">この${KIND_NAME[m.kind]}のまま確定</button>`; }
  }
  const mp = state.ui.meldPending;
  if (mp && mp.seat === seat) {
    return `<div class="ctx">
      ${step('①', true, `鳴く牌：${state.names[mp.from]}の ${tileHTML(state.seats[mp.from].river[mp.idx].tile, 'mini')}`)}
      ${step('②', true, `${KIND_NAME[mp.kind]}：${mp.own.map((t) => tileHTML(t, 'mini')).join('')}`)}
      ${step('③', false, '<b>切る牌を手牌からタップ</b>（鳴きと打牌を一緒に確定します）')}
      <div class="seg">${mp.back === undefined ? '<button data-act="meldreset">やり直し</button><button data-act="mode" data-v="river">やめる</button>' : '<button data-act="quickcancel">鳴くのをやめる</button>'}</div></div>`;
  }
  return `<div class="ctx">
    ${step('①', !!target, target ? `鳴く牌：${state.names[tg.from]}の ${tileHTML(target.tile, 'mini')}（${tg.idx + 1}打目）` : '相手の河から鳴く牌をタップ（槓なら飛ばす）')}
    ${!target && retroOk ? `<div class="seg"><small>鳴かれて河から消えた牌を鳴いた：</small>${[1, 2, 3].map((d) => (seat + d) % 4).map((f) => `<button data-act="extfrom" data-v="${f}" class="${state.ui.extFrom === f ? 'on' : ''}">${state.names[f]}</button>`).join('')}${state.ui.extFrom != null ? '<small>パレットで鳴いた牌を選ぶ</small>' : ''}</div>` : ''}
    ${target && retroOk && (target.calledBy ?? seat) === seat ? afterPickHTML(seat, tg) : ''}
    ${step('②', own.length > 0, `${state.names[seat]}の${hasHaipai ? '手牌' : 'パレット'}から使う牌を${hasHaipai ? 'タップ' : '選ぶ'}：${own.map((t) => tileHTML(t, 'mini')).join('') || '<small>未選択</small>'}`)}
    <div class="seg">${confirm}<button data-act="meldreset">やり直し</button><button data-act="mode" data-v="river">やめる</button></div>
    <p class="hint">鳴く家を変えるときは、その家の手牌をタップ。副露をタップすると削除・加槓・槓前のツモを直せます</p>
    ${selMeldHTML()}
  </div>`;
}

/** 鳴いた後に切った牌（自動で決まるもの／自分の河からタップして指定したもの） */
function afterPickHTML(seat, tg) {
  const river = state.seats[seat].river;
  if (river.length === 0) return '';
  const pick = state.ui.afterPick;
  if (pick != null && river[pick]) {
    const auto = afterCallIndex(seat, tg.from, tg.idx);
    const p = auto && auto.idx === pick ? tg.idx : placeForAfter(seat, tg.from, tg.idx, pick);
    const where = p === null ? `<b class="bad">${state.names[tg.from]}の河に、そうなる位置がありません（各家の河の枚数を確かめてください）</b>`
      : p !== tg.idx ? `確定すると、鳴かれた牌を${state.names[tg.from]}の${p + 1}打目に移します` : '';
    return `<p class="hint aftercallnote">鳴いた後に切った牌：${state.names[seat]}の${pick + 1}打目 ${tileHTML(river[pick].tile, 'mini')}（指定）${river[pick].draw !== undefined ? `。その前のツモ（${tileName(river[pick].draw)}）は取り消されます` : ''}。${where}</p>`;
  }
  const n = afterCallNote(seat, tg.from, tg.idx);
  return `<p class="hint aftercallnote">${n ? n + '。' : ''}違うときは、鳴いた後に切った牌を${state.names[seat]}の河からタップ</p>`;
}
/** ツモ牌を持っているときの槓：「槓する」を押して、手牌（とツモ牌）から使う牌をタップ */
function kanPanelHTML(seat) {
  const pd = state.ui.pendingDraw;
  if (!pd || pd.seat !== seat) return '';
  const possible = kanOptions([...currentHand(seat).tiles, pd.tile], state.seats[seat].melds);
  if (possible.length === 0) return '';
  if (!state.ui.kanPick) return '<button data-act="kanpick">槓する</button>';
  const pick = state.ui.pick && state.ui.pick.seat === seat ? state.ui.pick.keys : [];
  const tiles = pickTiles(seat, pick);
  const valid = possible.filter((o) => sameTiles(o.kind === 'ankan' ? o.tiles : [o.added], tiles));
  return `<div class="seg"><small>槓に使う牌をタップ（暗槓は4枚、加槓は1枚）</small> ${tiles.map((t) => tileHTML(t, 'mini')).join('')}
    ${valid.map((o) => { uiOptions.push(o); return `<button class="primary" data-act="kan" data-v="${uiOptions.length - 1}">${KIND_NAME[o.kind]}で確定</button>`; }).join('')}
    <button data-act="kanpick">やめる</button></div>`;
}

/**
 * 手牌の牌をタップして鳴き・槓に使う牌を選んでいる状態。
 * pick = { seat, keys: ['h3', 'd', ...] }（h=今の手牌の何枚目、d=ツモ牌）
 */
const pickTiles = (seat, keys) => {
  const hand = currentHand(seat).tiles;
  const pd = state.ui.pendingDraw && state.ui.pendingDraw.seat === seat ? state.ui.pendingDraw.tile : undefined;
  return keys.map((k) => (k === 'd' ? pd : hand[Number(k.slice(1))])).filter((t) => t !== undefined);
};
const sameTiles = (a, b) => JSON.stringify([...a].sort((x, y) => x - y)) === JSON.stringify([...b].sort((x, y) => x - y));
/** 鳴きの牌を選べる家か（切った直後で、捨てた家以外・配牌入力済み・まだ誰もツモっていない） */
const callPickable = () => false; // 鳴きは「副露」から入れる（切った直後はロンだけ受け付ける）
/**
 * 前の巡の牌に鳴くとき、鳴いた家のどの打牌が「鳴いた後の打牌」になるか。
 * 鳴きを入れた盤面で手番をたどり、鳴きの次に来るその家の打牌を返す。
 * 返り値：{ idx } … その家の河の idx 番目 / { idx: null } … まだ打牌がない（最後に切られた牌への鳴き） / null … たどれない
 */
function afterCallIndex(by, from, idx, kind = 'pon') {
  const r = state.seats[from].river[idx];
  if (!r) return null;
  const board = buildBoard();
  const meld = { kind, from, riverIndex: idx, called: r.tile, own: [] };
  board.seats = board.seats.map((sb, k) => ({
    ...sb,
    river: k === from ? sb.river.map((x, i) => (i === idx ? { ...x, calledBy: by } : x)) : sb.river,
    melds: k === by ? [...sb.melds.filter((m) => !(m.from === from && m.riverIndex === idx)), meld] : sb.melds,
  }));
  let steps = [];
  try { steps = replayTurns(board, false); } catch { return null; }
  const at = steps.findIndex((st) => st.kind === 'call' && st.meld === meld);
  if (at < 0) return null;
  const next = steps.slice(at + 1).find((st) => st.kind === 'discard');
  if (next && next.seat === by) return { idx: next.river };
  return board.seats[by].river.length > 0 && next ? null : { idx: null };
}
/** 「この牌を鳴くと、何打目が鳴いた後の打牌になるか」の案内 */
function afterCallNote(by, from, idx, kind) {
  const a = afterCallIndex(by, from, idx, kind);
  if (!a) return '';
  if (a.idx === null) return '';
  const r = state.seats[by].river[a.idx];
  return `この牌を鳴くと、${state.names[by]}の${a.idx + 1}打目 ${tileHTML(r.tile, 'mini')} が鳴いた後の打牌（手出し・ツモなし）になります`
    + (r.draw !== undefined ? `。その前に入れてあるツモ（${tileName(r.draw)}）は取り消されます${r.draw === r.tile ? '（ツモ切りではなく手牌から切ったことになります）' : ''}` : '');
}
/**
 * 河の牌を別の巡目へ動かす（move）／2枚を入れ替える（swap）。牌はツモ・ツモ切り・立直・鳴かれた印ごと動く。
 * 動かした後、鳴いた直後の打牌になった位置にツモが入っていたら外す（鳴いた後はツモがない）。
 */
function moveInRiver(kind, seat, from, to) {
  const moved = state.seats[seat].river[from].tile;
  let fixes = [];
  commit((st) => {
    if (kind === 'move') moveRiverTile(st, seat, from, to);
    else {
      const river = st.seats[seat].river;
      [river[from], river[to]] = [river[to], river[from]];
      const map = (i) => (i === from ? to : i === to ? from : i);
      for (const b of st.seats) b.melds = b.melds.map((m) => (m.from === seat && m.riverIndex !== undefined ? { ...m, riverIndex: map(m.riverIndex) } : m));
    }
    st.ui.riverMove = null; st.ui.selected = { seat, idx: to }; st.ui.riverInsert = null;
    // 鳴いた直後の打牌の位置に来た牌のツモを外す（commit の中では st が今の状態）
    afterCallCache = null;
    fixes = [...afterCallDiscards(true)[seat]].filter((i) => st.seats[seat].river[i]?.draw !== undefined);
    for (const i of fixes) { const r = st.seats[seat].river[i]; delete r.draw; r.tsumogiri = false; }
    afterCallCache = null;
  });
  const n = state.names[seat];
  const missing = issuesFor(seat).filter((i) => i.level === 'error').length;
  flash(`${n}の${tileName(moved)}を${to + 1}打目${kind === 'move' ? 'へ動かしました' : 'と入れ替えました'}`
    + (fixes.length ? `。${fixes.map((i) => `${i + 1}打目`).join('・')}は鳴いた直後の打牌なので、ツモを外して手出しにしました` : '')
    + (missing ? `。まだ矛盾が${missing}件あります（下の一覧を確認）` : ''));
}
/** 河の牌を idx から p へ動かしたときの、旧位置→新位置 */
function moveMap(n, idx, p) {
  const order = [...Array(n).keys()];
  const [x] = order.splice(idx, 1); order.splice(p, 0, x);
  const map = new Array(n); order.forEach((old, i) => { map[old] = i; });
  return map;
}
/** st の中で、from の河の idx の牌を p へ動かす（その河を指す副露の位置も合わせる） */
function moveRiverTile(st, from, idx, p) {
  if (idx === p) return;
  const river = st.seats[from].river;
  const map = moveMap(river.length, idx, p);
  const [x] = river.splice(idx, 1); river.splice(p, 0, x);
  for (const b of st.seats) b.melds = b.melds.map((m) => (m.from === from && m.riverIndex !== undefined ? { ...m, riverIndex: map[m.riverIndex] } : m));
}
/**
 * 「鳴いた後に切った牌」が by の河の k 番目になるように、鳴かれた牌（from の河の idx）を置く位置を探す。
 * 鳴かれた牌は河から消えるので、入力した位置がずれていることが多い。見つからなければ null。
 */
function placeForAfter(by, from, idx, k, kind) {
  const n = state.seats[from].river.length;
  const saved = state;
  const hits = [];
  try {
    for (let p = 0; p < n; p++) {
      const trial = structuredClone(saved);
      moveRiverTile(trial, from, idx, p);
      state = trial;
      const a = afterCallIndex(by, from, p, kind);
      if (a && a.idx === k) hits.push(p);
    }
  } finally { state = saved; }
  if (hits.length === 0) return null;
  return hits.sort((a, b) => Math.abs(a - idx) - Math.abs(b - idx))[0];
}
/** 副露の入力で、自分の手牌から使う牌を選べるか */
const meldPick = (s) => state.ui.mode === 'meld' && state.ui.seat === s && (state.seats[s].haipai ?? []).length === 13;

/** 手牌から切る入力が使えるか（配牌が13枚入っていて「ツモも入れる」がオン） */
/** 局の開始時の手牌（13枚）が入っている家 */
/** 河の途中の牌への鳴き（鳴いた後の打牌を河から指定する）を入れられる家：配牌が13枚あるか、配牌なしで手牌だけの家（写真から入れた局など） */
const canRetro = (s) => { const n = (state.seats[s].haipai ?? []).length; return n === 13 || n === 0; };
const hasStartHand = (s) => (state.seats[s].haipai ?? []).length === 13;
const cutMode = (s) => state.ui.withDraw && state.ui.mode === 'river' && state.ui.seat === s && (state.seats[s].haipai ?? []).length === 13;

/** 卓に出す手牌：編集中なら編集している方、そうでなければ倒した手牌（なければ配牌） */
function shownHand(s) {
  const b = state.seats[s];
  const editing = state.ui.seat === s && state.ui.mode === 'hand';
  if (editing) return editsFinal(s) ? { kind: 'final', tiles: b.hand } : { kind: 'haipai', tiles: b.haipai ?? [] };
  const mp = state.ui.meldPending;
  if (mp && mp.seat === s) {
    const tiles = [...currentHand(s).tiles];
    for (const t of mp.own) { const i = tiles.indexOf(t); if (i >= 0) tiles.splice(i, 1); }
    return { kind: 'meldcut', tiles, unknown: 0 };
  }
  if (cutMode(s) || meldPick(s) || hasStartHand(s)) { const c = currentHand(s); return { kind: 'current', tiles: c.tiles, unknown: c.unknown }; }
  if (b.hand.length > 0) return { kind: 'hand', tiles: b.hand };
  return { kind: 'haipai', tiles: b.haipai ?? [] };
}
function handRow(s) {
  const b = state.seats[s];
  const sh = state.ui.selectedHand;
  const shown = shownHand(s);
  const tag = '';
  const cutting = shown.kind === 'current' || shown.kind === 'meldcut';
  const pick = state.ui.pick && state.ui.pick.seat === s ? state.ui.pick.keys : [];
  // ツモ和了の和了牌を選んでいるとき：和了した家の手牌をタップして和了牌にできる
  const winPick = state.ui.mode === 'win' && state.result.kind === 'agari' && Number(state.result.winner) === s && Number(state.result.from) === s;
  if (winPick) {
    const wt = state.result.winTile ?? (state.ui.pendingDraw && state.ui.pendingDraw.seat === s ? state.ui.pendingDraw.tile : null);
    const tiles = shown.tiles.map((t) => tileHTML(t, 'cuttable', `data-act="wintile" data-seat="${s}" data-t="${t}"`)).join('');
    const melds0 = b.melds.map((m, i) => (m.kind === 'kakan' ? '' : `<span class="meld" data-seat="${s}" data-idx="${i}">${meldTiles(m, s, i)}</span>`)).filter(Boolean).reverse().join('');
    const pdw = !state.result.winTile && state.ui.pendingDraw && state.ui.pendingDraw.seat === s;
    return `${tiles}<span class="gap"></span>${wt ? tileHTML(wt, `drawn winning ${pdw ? 'cuttable' : ''}`, pdw ? `data-act="wintile" data-seat="${s}" data-t="${wt}" data-drawn="1"` : '') : '<span class="tile ghost small"><span class="face">和了</span></span>'}<span class="gap"></span>${melds0}`;
  }
  const hand = tag + shown.tiles.map((t, i) => (cutting
    ? tileHTML(t, `cuttable ${pick.includes(`h${i}`) ? 'picked' : ''}`, `data-act="${shown.kind === 'meldcut' ? 'meldcut' : meldPick(s) ? 'mpick' : 'cut'}" data-seat="${s}" data-t="${t}" data-key="h${i}"`)
    : tileHTML(t, sh && sh.seat === s && sh.idx === i ? 'sel' : '', `data-act="hand" data-seat="${s}" data-idx="${i}"`))).join('')
    + (cutting && shown.unknown > 0 ? Array.from({ length: shown.unknown }, () => `<span class="tile ghost unknown" data-act="unk" data-seat="${s}" title="タップしてツモった牌を選ぶ"><span class="face">?</span></span>`).join('') : '');
  // 副露は右端から内側へ順に並ぶ
  const melds = b.melds.map((m, i) => (m.kind === 'kakan' ? '' : `<span class="meld" data-act="meld" data-seat="${s}" data-idx="${i}">${meldTiles(m, s, i)}</span>`))
    .filter(Boolean).reverse().join('');
  const editing = state.ui.seat === s && state.ui.mode === 'hand';
  const limit = shown.kind === 'haipai' ? 13 : handLimit(s);
  const empty = editing && shown.tiles.length < limit && !sh ? '<span class="tile ghost"><span class="face">＋</span></span>' : '';
  const mpv = state.ui.meldPending && state.ui.meldPending.seat === s
    ? `<span class="gap"></span><span class="meld preview">${meldTiles({ ...state.ui.meldPending, called: state.seats[state.ui.meldPending.from].river[state.ui.meldPending.idx].tile }, s, -1)}</span>` : '';
  if (mpv) return `${hand}${mpv}<span class="gap"></span>${melds}`;
  const pdTile = state.ui.pendingDraw && state.ui.pendingDraw.seat === s
    ? `<span class="gap"></span>${tileHTML(state.ui.pendingDraw.tile, `drawn ${cutting ? 'cuttable' : ''} ${pick.includes('d') ? 'picked' : ''}`, cutting ? `data-act="${meldPick(s) ? 'mpick' : 'cut'}" data-seat="${s}" data-t="${state.ui.pendingDraw.tile}" data-drawn="1" data-key="d"` : '')}`
    : cutting && cutMode(s) && expectsDraw(s) ? '<span class="gap"></span><span class="tile ghost small"><span class="face">ツモ</span></span>' : '';
  if (pdTile) return `${hand}${empty}${pdTile}<span class="gap"></span>${melds}`;
  if (editing && shown.kind === 'haipai' && b.melds.length) return `${hand}${empty}<small class="meldnote">局の開始時の手牌（副露は表示しません）</small>`;
  if (shown.tiles.length === 0 && !empty && b.melds.length === 0) return `<span class="placeholder wide">${b.hand.length === 0 && (b.haipai ?? []).length === 0 ? '手牌' : ''}</span>`;
  return `${hand}${empty}<span class="gap"></span>${melds}`;
}

function layerHTML(s) {
  const c = currentCounts[s];
  const active = state.ui.seat === s;
  const handBad = currentIssues.some((i) => i.seat === s && (i.area === 'hand' || i.area === 'haipai') && i.level !== 'warn');
  const riverBad = issuesFor(s, 'river').length > 0;
  const meldBad = issuesFor(s, 'meld').length > 0;
  const riichi = state.seats[s].river.some((r) => r.riichi);
  return `<div class="layer ${active ? 'active' : ''} ${rel(s) % 2 ? '' : 'upright'}" style="transform:rotate(${SEAT_ROT[rel(s)]}deg)">
    <div class="zone river-zone ${riverBad ? 'bad' : ''} ${active && state.ui.mode === 'river' ? 'editing' : ''}" data-act="zone" data-zone="river" data-seat="${s}">${riverRows(s)}</div>
    <div class="zone hand-zone ${handBad || meldBad ? 'bad' : ''} ${active && (state.ui.mode === 'hand' || state.ui.mode === 'meld') ? 'editing' : ''}" data-act="zone" data-zone="hand" data-seat="${s}">${handRow(s)}</div>
    <div class="seatlabel ${handBad ? 'bad' : ''}" data-act="zone" data-zone="label" data-seat="${s}">
      <b>${windOf(s)}</b>${state.names[s]}${riichi ? '<span class="stick"></span>' : ''}
      <span class="cnt ${handBad || handOver(s) ? 'ng' : 'ok'}">${hasStartHand(s) ? `${shownHand(s).tiles.length + (state.ui.pendingDraw && state.ui.pendingDraw.seat === s ? 1 : 0)}枚${handOver(s) ? `・${handOver(s)}枚多い` : ''}` : `${c.haipai}/13`}</span>
    </div>
  </div>`;
}

function centerHTML() {
  const st = state.setup;
  const editing = state.ui.mode === 'dora' || state.ui.mode === 'ura';
  return `<div class="center ${editing ? 'editing' : ''}" data-act="center">
    <div class="kyoku">${KYOKU[st.kyoku]}</div>
    <div class="sub">${st.honba}本場 供託${st.kyotaku}</div>
    <div class="dora">${st.doraIndicators.map((t) => tileHTML(t, 'mini')).join('') || '<span class="tile mini ghost"><span class="face"></span></span><small>ドラ</small>'}</div>
    ${st.uraIndicators.length ? `<div class="dora ura">${st.uraIndicators.map((t) => tileHTML(t, 'mini')).join('')}</div>` : ''}
  </div>`;
}

let currentIssues = [];
let currentCounts = [];

function seatTabsHTML() {
  return `<div class="tabs seats">${[0, 1, 2, 3].map((s) => {
    const bad = currentIssues.some((i) => i.seat === s && i.level !== 'warn');
    return `<button data-act="pickseat" data-v="${s}" class="${state.ui.seat === s ? 'on' : ''} ${bad ? 'ng' : ''}">${windOf(s)} ${state.names[s]}<small>${REL_NAME[rel(s)]}</small></button>`;
  }).join('')}</div>`;
}
/** あまり使わない操作。パレットの下に並べる */
function moreHTML() {
  const ui = state.ui;
  const afterRiichi = state.seats[ui.seat].river.some((x) => x.riichi);
  const sw = (act, on, label) => `<button data-act="${act}" class="${on ? 'on' : ''}" aria-pressed="${!!on}">${label}</button>`;
  const tg = (v, on, label) => `<button data-act="nexttg" data-v="${v}" class="${on ? 'on' : ''}">${label}</button>`;
  return `<section class="more"><b>くわしい操作</b>
    ${ui.mode === 'river' ? `<p class="hint">パレットの牌は、上にはじくとツモ切り、下にはじくと手出しになります</p>${seatTabsHTML()}
    <div class="seg"><small>押したときの記録：</small>${tg('auto', ui.nextFlag === 'auto' && !afterRiichi, '区別なし')}${tg('tedashi', ui.nextFlag === 'tedashi' && !afterRiichi, '手出し')}${tg('tsumogiri', ui.nextFlag === 'tsumogiri' || afterRiichi, 'ツモ切り')}</div>
    <div class="seg">${sw('autoadv', ui.autoAdvance, '1打ごとに次の家へ進む')}${sw('withdraw', ui.withDraw, '手牌のある家はツモも入れる')}${sw('otherdraw', ui.otherDraw, '手牌のない家もツモを入れる')}${sw('dragmode', ui.dragMode, 'ドラッグで置く')}</div>
    ${ui.dragMode ? '<p class="hint">パレットの牌を卓へ：右半分ならツモ切り、左半分なら手出し。家の手牌の欄に落とすと開始時の手牌に入ります</p>' : ''}` : ''}
    <div class="tools"><select data-act="samplesel" aria-label="サンプル"><option value="">サンプル</option>${SAMPLES.map(([n], i) => `<option value="${i}">${n}</option>`).join('')}</select><button data-act="clear" class="hold" title="長押しで全消去"><span class="hold-fill" aria-hidden="true"></span><span class="hold-label">全消去</span></button></div>
  </section>`;
}

function issuesHTML() {
  const errors = currentIssues.filter((i) => i.level !== 'warn');
  const warns = currentIssues.filter((i) => i.level === 'warn');
  const warnHTML = warns.map((i) => `<button class="issue warn" data-act="goissue" data-v="${currentIssues.indexOf(i)}">${i.message}</button>${i.sticks ? `<button class="fixbtn" data-act="fixsticks" data-v="${currentIssues.indexOf(i)}">${state.names[state.result.winner]}${i.sticks > 0 ? 'に' : 'から'}${Math.abs(i.sticks).toLocaleString('en-US')}点${i.sticks > 0 ? '足す' : '引く'}</button>` : ''}`).join('');
  if (errors.length === 0) return `<div class="issues ok">${warns.length ? `矛盾はありませんが、注意が${warns.length}件あります` : "入力に矛盾はありません"}${warnHTML}</div>`;
  const open = state.ui.issuesOpen;
  const list = open ? errors : errors.slice(0, 2);
  return `<div class="issues">
    <div class="ih"><b>要確認 ${errors.length}件</b>${errors.length > 2 ? `<button data-act="toggleissues">${open ? '閉じる' : 'すべて表示'}</button>` : ''}</div>
    ${list.map((i) => `<div class="issue-row"><button class="issue" data-act="goissue" data-v="${currentIssues.indexOf(i)}">${i.message}</button>${i.fix ? `<button class="fixbtn" data-act="fix" data-v="${currentIssues.indexOf(i)}">${i.fix.label}</button>` : ''}${(i.fixes ?? []).map((f, k) => `<button class="fixbtn" data-act="fix2" data-v="${currentIssues.indexOf(i)}" data-k="${k}">${f.label}</button>`).join('')}</div>`).join('')}
    ${warnHTML}
  </div>`;
}

/**
 * パレットで選んだ牌を、今どこに置くか。残り枚数は「そこに置いたとして5枚目にならないか」で数える（core/tiles.ts の remainingAt）。
 * 置いても卓の牌が増えない場所（配牌にある牌をその家の河やツモに入れる、など）なら、4枚見えていても選べる。
 */
function palettePlace() {
  const { seat, selected: sel, riverInsert, selectedHand } = state.ui;
  if (state.ui.fillFinal != null) return { kind: 'hand', seat: state.ui.fillFinal };
  if (fillingDraw()) return { kind: 'draw', seat: sel.seat, idx: sel.idx };
  if (state.ui.mode === 'hand' && editsFinal(seat)) return { kind: 'hand', seat, idx: selectedHand && selectedHand.seat === seat ? selectedHand.idx : undefined };
  if (fillingHaipai()) return { kind: 'haipai', seat, idx: selectedHand && selectedHand.seat === seat ? selectedHand.idx : undefined };
  if (fillingRiver()) return { kind: 'river', seat, mode: riverInsert === 'replace' || riverInsert === 'before' ? riverInsert : 'append', idx: sel?.idx };
  return { kind: 'loose' };
}
const paletteRemaining = (t, place = palettePlace(), board = buildBoard()) => remainingAt(board, t, place, pendingTiles());
/** その家の河にもう1枚置くと、この局で切れる枚数を超えるなら、その知らせ */
function riverFullError(seat) {
  const board = buildBoard();
  const lim = riverLimits(board);
  const n = state.seats[seat].river.length;
  if (n + 1 > lim.seat[seat]) return `${state.names[seat]}の河はもう${n}枚です。この局の鳴き・槓の数では${lim.seat[seat]}枚までしか切れません`;
  const total = board.seats.reduce((k, b) => k + b.river.length, 0);
  if (total + 1 > lim.total) return `河が合わせて${total}枚です。山のツモは70回なので、これ以上は切れません（チー・ポンを入れると増えます）`;
  return null;
}
/** 大きいパレットから卓へドラッグして河を作る入力（河の入力中だけ） */
const dragOn = () => !!state.ui.dragMode && state.ui.mode === 'river';
const fillingHaipai = () => state.ui.mode === 'hand' && state.ui.handTarget === 'haipai';
/** パレットで河に置く（最後に足す・この前に入れる・差し替え）。ツモを入れながら切る入力（手牌から切る）は除く */
const fillingRiver = () => state.ui.mode === 'river' && !state.ui.riverMove
  && ((state.ui.riverInsert === 'before' || state.ui.riverInsert === 'replace') && state.ui.selected?.seat === state.ui.seat
    || (!state.ui.riverInsert && !cutMode(state.ui.seat)));
const fillingDraw = () => state.ui.mode === 'river' && state.ui.riverInsert === 'draw' && state.ui.selected;
function paletteHTML() {
  const c = usedCounts();
  const place = palettePlace();
  const board = buildBoard();
  const big = dragOn();
  return `<div class="palette ${big ? 'big' : ''}">${PALETTE.map((row) => `<div class="prow">${row.filter((t) => akaOn() || !isRed(t)).map((t) => {
    const n = place.kind === 'loose' ? remaining(t, c) : paletteRemaining(t, place, board);
    return `<button class="pt ${n <= 0 ? 'none-left' : ''}" data-act="pal" data-t="${t}" ${n <= 0 ? 'disabled' : ''}>${tileHTML(t)}<i>${n}</i></button>`;
  }).join('')}</div>`).join('')}</div>`;
}

function contextHTML() {
  const { mode, seat, selected } = state.ui;
  const b = state.seats[seat];
  if (mode === 'river') {
    const r = selected && state.seats[selected.seat].river[selected.idx];
    return r ? riverEditHTML(r, selected) : `${lastCutHTML()}${turnHTML(seat)}`;
  }
  if (mode === 'hand') {
    const sh = state.ui.selectedHand;
    // 写真から入れた家は、開始時の手牌と終局の手牌（写真の手牌）を切り替えて直せる
    const tabs = keepsFinal(b)
      ? `<div class="seg"><button data-act="htarget" data-v="haipai" class="${editsFinal(seat) ? '' : 'on'}">開始時の手牌</button><button data-act="htarget" data-v="hand" class="${editsFinal(seat) ? 'on' : ''}">終局の手牌（写真）</button></div>` : '';
    if (editsFinal(seat)) {
      const arr = b.hand;
      const limit = handLimit(seat);
      return `<div class="ctx">${tabs}
      <div class="seg"><b>${state.names[seat]}の終局の手牌 ${arr.length}/${limit}</b>
      ${sh && arr[sh.idx] !== undefined ? `選択中 ${tileHTML(arr[sh.idx], 'mini')} <button data-act="delhand">削除</button><small>パレットで選ぶと差し替え</small>`
        : `<small>写真に写っていた手牌（副露を除く）。牌をタップすると差し替え・削除、パレットで足す</small>`}</div>
      ${clearHandHTML(seat)}</div>`;
    }
    const arr = b.haipai ?? [];
    return `<div class="ctx">${tabs}
      <div class="seg"><b>${state.names[seat]}の手牌（局の開始時） ${arr.length}/13</b>
      ${sh && arr[sh.idx] !== undefined ? `選択中 ${tileHTML(arr[sh.idx], 'mini')} <button data-act="delhand">削除</button><small>パレットで選ぶと差し替え</small>`
        : `<small>${arr.length >= 13 ? '13枚そろいました。牌をタップすると差し替え・削除できます' : 'パレットで13枚選ぶ。牌をタップすると差し替え・削除'}</small>`}</div>
      ${clearHandHTML(seat)}
      ${arr.length >= 13 ? '<div class="seg"><button class="primary" data-act="mode" data-v="river">ツモ・打牌の入力へ</button></div>' : ''}</div>`;
  }
  if (mode === 'meld') return meldPanelHTML(seat);
  if (mode === 'dora' || mode === 'ura') {
    const list = mode === 'dora' ? state.setup.doraIndicators : state.setup.uraIndicators;
    return `<div class="ctx"><div class="seg"><button data-act="mode" data-v="dora" class="${mode === 'dora' ? 'on' : ''}">ドラ</button><button data-act="mode" data-v="ura" class="${mode === 'ura' ? 'on' : ''}">裏ドラ</button></div><div class="seg">${mode === 'dora' ? 'ドラ表示牌' : '裏ドラ表示牌'}：${list.map((t, i) => tileHTML(t, 'mini', `data-act="deldora" data-kind="${mode}" data-idx="${i}"`)).join('') || 'なし'}
      <small>タップで削除</small></div></div>`;
  }
  return '';
}

function selMeldHTML() {
  const sm = state.ui.selectedMeld;
  if (!sm || sm.seat !== state.ui.seat) return '';
  const b = state.seats[sm.seat];
  const m = b.melds[sm.idx];
  if (!m) return '';
  const tag = { chi: 'チー', pon: 'ポン', daiminkan: '明槓', ankan: '暗槓', kakan: '加槓' }[m.kind];
  const canKakan = m.kind === 'pon' && !b.melds.some((x) => x.kind === 'kakan' && x.ponIndex === sm.idx);
  const kan = m.kind === 'ankan' ? m : b.melds.find((x) => x.kind === 'kakan' && x.ponIndex === sm.idx);
  return `<div class="seg">選択中：${tag}
    ${canKakan ? `<button data-act="kakan">加槓する（${b.river.length}打目の後）</button>` : ''}
    <button data-act="delmeld">削除</button></div>
    ${kan ? `<div class="seg">槓する前のツモ：${kan.draw !== undefined ? tileHTML(kan.draw, 'mini') : '<small>未入力</small>'}
      <button data-act="rinsert" data-v="kandraw" class="${state.ui.riverInsert === 'kandraw' ? 'on' : ''}">${kan.draw !== undefined ? '変える' : '入れる'}</button></div>` : ''}`;
}

function setupHTML() {
  const st = state.setup;
  return `<details class="setup" ${state.ui.setupOpen ? 'open' : ''}><summary>${KYOKU[st.kyoku]} ${st.honba}本場 供託${st.kyotaku} ｜ ${st.scores.join(' / ')}</summary>
    <div class="grid">
      <label>局<select data-bind="setup.kyoku">${KYOKU.map((k, i) => `<option value="${i}" ${i == st.kyoku ? 'selected' : ''}>${k}</option>`).join('')}</select></label>
      <label>本場<input type="number" min="0" data-bind="setup.honba" value="${st.honba}"></label>
      <label>供託<input type="number" min="0" data-bind="setup.kyotaku" value="${st.kyotaku}"></label>
      <label>赤<select data-act="akasel"><option value="1" ${akaOn() ? 'selected' : ''}>赤あり（各色の五に赤1枚）</option><option value="0" ${akaOn() ? '' : 'selected'}>赤なし</option></select></label>
      <label>自分の席<select data-bind="me">${[0, 1, 2, 3].map((s) => `<option value="${s}" ${s == state.me ? 'selected' : ''}>起家から${s + 1}番目</option>`).join('')}</select></label>
    </div>
    <div class="grid">${[0, 1, 2, 3].map((s) => `<label>${s === 0 ? '起家' : `起家+${s}`}<input data-bind="names.${s}" value="${state.names[s]}"><input type="number" step="100" data-bind="setup.scores.${s}" value="${st.scores[s]}"></label>`).join('')}</div>
  </details>`;
}

function resultHTML() {
  const r = state.result;
  const opt = (sel, includeTsumo) => [0, 1, 2, 3].map((s) => `<option value="${s}" ${s == sel ? 'selected' : ''}>${state.names[s]}${includeTsumo && s == r.winner ? '（ツモ）' : ''}</option>`).join('');
  return `<div class="ctx result">
    <div class="seg"><button data-act="rkind" data-v="none" class="${r.kind === 'none' ? 'on' : ''}">未入力</button><button data-act="rkind" data-v="agari" class="${r.kind === 'agari' ? 'on' : ''}">和了</button><button data-act="rkind" data-v="ryukyoku" class="${r.kind === 'ryukyoku' ? 'on' : ''}">流局</button></div>
    ${r.kind === 'none' ? '<p class="hint">局の結果を選ぶと、終わり方（最後に捨てた家・和了の形）と河の枚数の整合もチェックします</p>' : r.kind === 'agari' ? `<div class="grid">
      <label>和了者<select data-bind="result.winner">${opt(r.winner)}</select></label>
      <label>放銃者<select data-bind="result.from">${opt(r.from, true)}</select></label>
      <label>点数表記<input data-bind="result.points" value="${r.points}" placeholder="30符2飜2900点"></label>
    </div>
    ${r.winner == r.from ? `<div class="seg">和了牌：${r.winTile ? tileHTML(r.winTile, 'mini') : '未入力'} <button data-act="mode" data-v="win" class="${state.ui.mode === 'win' ? 'on' : ''}">選ぶ</button></div>${state.ui.mode === 'win' ? '<p class="hint">和了牌を、パレットか和了した家の手牌からタップ</p>' : ''}` : '<p class="hint">ロン牌は放銃者の河の最後の牌として扱います（槍槓は加槓した牌）</p>'}
    ${dialHTML()}
    <label class="wide">役（1行に1つ）<textarea data-bind="result.yaku" rows="3" placeholder="断幺九(1飜)">${r.yaku}</textarea></label>`
    : `<label class="wide">流局の種類<input data-bind="result.reason" value="${r.reason}"></label>`}
    ${r.kind === 'none' ? '' : `<div class="grid">${[0, 1, 2, 3].map((s) => `<label>${state.names[s]}の収支<input type="number" step="100" data-bind="result.deltas.${s}" value="${r.deltas[s]}"></label>`).join('')}</div>`}
  </div>`;
}

// ---------- 点数のダイヤル（翻と符を弧のダイヤルで回して、点数表記と収支を入れる） ----------
const dialState = () => (state.ui.dial ??= { tab: 'han', han: 2, fu: 3 });
function dialScore() {
  const d = dialState(), r = state.result, st = state.setup;
  return agariScore({ han: HAN_STEPS[d.han], fu: FU_STEPS[d.fu], winner: Number(r.winner), from: Number(r.from), dealer: st.kyoku % 4, honba: Number(st.honba) || 0, kyotaku: (Number(st.kyotaku) || 0) + riichiSeats(buildBoard()).length }); // この局の立直棒も和了者が受け取る
}
function dialHTML() {
  const d = dialState();
  const list = d.tab === 'han' ? HAN_STEPS : FU_STEPS;
  const sel = d.tab === 'han' ? d.han : d.fu;
  const sc = dialScore();
  return `<div class="dial">
    <div class="dial-head">
      <div class="seg"><button data-act="dialtab" data-v="han" class="${d.tab === 'han' ? 'on' : ''}">翻 ${HAN_STEPS[d.han]}</button><button data-act="dialtab" data-v="fu" class="${d.tab === 'fu' ? 'on' : ''}">符 ${FU_STEPS[d.fu]}</button></div>
      <div class="dial-out"><b class="num">${sc.total.toLocaleString('en-US')}</b><small>${sc.points}</small></div>
    </div>
    <div class="dial-arc" data-dial="1" style="--pos:${sel}" aria-label="${d.tab === 'han' ? '翻' : '符'}を選ぶ（左右にドラッグかタップ）"><i class="dial-mark" aria-hidden="true"></i>
      ${list.map((v, i) => `<button data-act="dialpick" data-v="${i}" class="dial-t ${i === sel ? 'on' : ''}" style="--i:${i}" aria-pressed="${i === sel}">${v}</button>`).join('')}
    </div>
    <button data-act="dialapply" class="dial-apply">この点数を入れる（点数表記と収支）</button>
  </div>`;
}

function outputHTML() {
  const o = state.ui.output;
  if (!o) return '';
  if (!o.ok) return `<div id="output" class="out bad">組めませんでした：${o.message}</div>`;
  return `<div id="output" class="out good">
    <p>${o.randomized ? '天鳳形式で出力しました。入力していない配牌・ツモはランダムで補っています（もう一度押すと補い方が変わります）。' : '天鳳形式で出力しました。すべて入力どおりで、ランダムで補った所はありません。'}<br><small>この結果は上の「保存」で局に残ります</small></p>
    <div class="haipai">${o.haipai.map((h, s) => `<div><b>${state.names[s]}の開始時の手牌</b>${h.map((t) => tileHTML(t, 'mini')).join('')}</div>`).join('')}</div>
    <div class="seg"><button data-act="copy">URLをコピー</button><a href="${o.url}" target="_blank" rel="noopener">天鳳の牌譜エディタで開く</a></div>
    <textarea readonly rows="3" class="url">${o.url}</textarea>
  </div>`;
}

function render() {
  // 直していた牌の選択が外れた（副露の取り消しなど）ら、元の手番に戻す
  if (state.ui.turnBack && !state.ui.selected) backToTurn();
  renderWaiting = false;
  afterCallCache = null;
  uiOptions = [];
  const MODES = [['river', '河'], ['meld', '副露'], ['hand', '手牌'], ['dora', 'ドラ'], ['ura', '裏ドラ'], ['result', '結果']];
  const mode = state.ui.mode === 'win' ? 'result' : state.ui.mode;
  const board = buildBoard();
  save(); // 視点や選択もリロード後に戻せるように保存する
  const resultEntered = state.result.kind !== 'none';
  currentIssues = diagnose(board, state.names, { resultEntered });
  currentCounts = seatCounts(board);

  const app = root.getElementById('app');
  if (!root.getElementById('table')) {
    app.innerHTML = `<div class="head"><div id="setup"></div><header id="hdr"></header></div>
      <div class="table-wrap"><div id="table"></div></div><div id="pad"></div><div id="dock"></div>`;
  }
  // 牌を選ぶ入力のときは、操作欄・手牌・パレットを画面の下に置いたままにする（スクロールも、押す位置のずれもなくす）
  const pad = mode !== 'result' || state.ui.mode === 'win';
  const undo = `<button data-act="undo" ${history.length ? '' : 'disabled'}>戻す</button>`; // よく使うので、操作欄があればそちらに出す
  root.getElementById('hdr').innerHTML = `<div class="tools">${pad ? '' : undo}<button data-act="redo" ${future.length ? '' : 'disabled'}>やり直す</button><button data-act="showmore">ほか</button></div>`;
  root.getElementById('setup').innerHTML = setupHTML();
  const table = root.getElementById('table');
  const errors = currentIssues.filter((i) => i.level !== 'warn').length;
  table.innerHTML = [0, 1, 2, 3].map(layerHTML).join('') + centerHTML() + (errors ? `<button class="errchip" data-act="showissues">要確認 ${errors}件</button>` : '');
  const tabs = `<div class="tabs modes">${MODES.map(([k, v]) => `<button data-act="mode" data-v="${k}" class="${mode === k ? 'on' : ''}">${v}</button>`).join('')}</div>`;
  const padEl = root.getElementById('pad');
  const ctxTop = padEl.querySelector('.ctx')?.scrollTop ?? 0;
  // 副露の牌を手牌から選ぶときは、パレットは使わない。しまって、相手の河を見えるようにする
  const needPalette = mode !== 'meld' || !hasStartHand(state.ui.seat) || state.ui.extFrom != null || state.ui.riverInsert === 'kandraw' || state.ui.ankanNext;
  padEl.hidden = !pad;
  padEl.dataset.mode = state.ui.mode;
  padEl.innerHTML = !pad ? '' : `${mode === 'hand' || (mode === 'meld' && state.ui.meldPending?.back === undefined) ? seatTabsHTML() : ''}${mode === 'result' ? '' : contextHTML()}
    ${bigHandHTML()}<div class="padtabs">${undo}${tabs}</div>${needPalette ? paletteHTML() : ''}${callSheetHTML()}`;
  const ctxEl = padEl.querySelector('.ctx');
  if (ctxEl) ctxEl.scrollTop = ctxTop;
  host.toggleAttribute('data-pad', pad);
  root.getElementById('dock').innerHTML = `
    ${pad ? '' : seatTabsHTML() + tabs}
    ${mode === 'result' ? resultHTML() : ''}
    ${issuesHTML()}
    ${!resultEntered ? '<p class="hint gohint">結果（和了／流局）を入力すると出力できます。入力途中の河の枚数差はエラーにしません</p>' : ''}
    <button class="go" data-act="build" ${currentIssues.some((i) => i.level !== 'warn') || !resultEntered ? 'disabled' : ''}>天鳳形式で出力<small>未入力の配牌・ツモはランダムで補います</small></button>
    ${outputHTML()}
    ${moreHTML()}
    ${flashMsg ? `<div class="flash ${pad ? 'top' : ''}">${flashMsg}</div>` : ''}`;
  const det = root.querySelector('details.setup');
  if (det) det.addEventListener('toggle', () => { state.ui.setupOpen = det.open; });
}

// ---------- ドラッグで河に置く ----------
/** パレットの牌 t を、今の家の河に置く。tsumogiri：右半分に落としたら true（ツモ切り）、左半分なら false（手出し） */
function dropRiver(t, tsumogiri) {
  const seat = state.ui.seat;
  if (remaining(t, usedCounts()) <= 0 && !(state.ui.pendingDraw && state.ui.pendingDraw.seat === seat && state.ui.pendingDraw.tile === t && !tsumogiri)) return flash(`${tileName(t)}はもう残っていません`);
  const b = state.seats[seat];
  const full = riverFullError(seat);
  if (full) return flash(full);
  const afterRiichi = b.river.some((r) => r.riichi);
  if (afterRiichi && !tsumogiri) return flash('立直後は手出しできません。ツモ切りにしてください');
  const pd = state.ui.pendingDraw && state.ui.pendingDraw.seat === seat ? state.ui.pendingDraw.tile : undefined;
  const riichi = !!state.ui.riichiNext && !afterRiichi;
  const name = state.names[seat];
  if (cutMode(seat)) {
    // 開始時の手牌がある家：ツモ切りは「その牌をツモって切る」、手出しは「手牌からその牌を切る」
    if (tsumogiri && !expectsDraw(seat)) return flash('鳴いた直後なのでツモはありません。手牌から切る牌を押してください');
    if (!tsumogiri) {
      if (pd === undefined && expectsDraw(seat)) return flash('手出しの前に、パレットをタップしてツモ牌を選んでください');
      const inHand = shownHand(seat).tiles.some((x) => x === t) || pd === t;
      if (!inHand) return flash(`${tileName(t)}は${name}の手牌にありません`);
    }
    state.ui.pendingDraw = null; state.ui.riichiNext = false;
    return commit((st) => {
      const rt = { tile: t, tsumogiri };
      const draw = tsumogiri ? t : pd;
      if (draw !== undefined) rt.draw = draw;
      if (riichi) rt.riichi = true;
      st.seats[seat].river.push(rt);
      st.ui.selected = null; st.ui.riverInsert = null;
      st.ui.callWindow = { from: seat, idx: st.seats[seat].river.length - 1 };
      if (st.ui.autoAdvance) st.ui.seat = (seat + 1) % 4;
      st.ui.flashAfter = `${name}：${tileName(t)}を${tsumogiri ? 'ツモ切り' : '手出し'}`;
    });
  }
  state.ui.turnBack = null;
  // 河だけ記録する家：その家の河の最後に足す。ドラッグのときは家を動かさない（1人の河を続けて並べられるように）
  const advance = state.ui.autoAdvance && !dragOn();
  state.ui.pendingDraw = null; state.ui.riichiNext = false;
  return commit((st) => {
    const rt = { tile: t, tsumogiri };
    if (st.ui.withDraw && tsumogiri) rt.draw = t; else if (pd !== undefined) rt.draw = pd;
    if (riichi) rt.riichi = true;
    st.seats[seat].river.push(rt);
    st.ui.riverInsert = null; st.ui.callWindow = null;
    if (advance) nextTurn(st, seat); else st.ui.selected = { seat, idx: st.seats[seat].river.length - 1 };
    st.ui.flashAfter = `${name}の${st.seats[seat].river.length}打目：${tileName(t)}を${tsumogiri ? 'ツモ切り' : '手出し'}`;
  });
}
/** パレットの牌を上にはじくとツモ切り、下にはじくと手出し */
let flick = null; // { t, x0, y0 }
const FLICK_PX = 18;
root.addEventListener('pointerdown', (ev) => {
  flick = null;
  if (ev.button > 0 || dragOn() || state.ui.mode !== 'river' || state.ui.riverInsert || state.ui.fillFinal != null) return;
  const pt = ev.target.closest?.('.palette .pt');
  if (!pt || pt.disabled) return;
  flick = { t: Number(pt.dataset.t), x0: ev.clientX, y0: ev.clientY };
  try { pt.setPointerCapture(ev.pointerId); } catch { /* 取れない環境でも root で拾える */ }
}, { signal: listeners.signal });
root.addEventListener('pointerup', (ev) => {
  if (!flick) return;
  const { t, x0, y0 } = flick;
  flick = null;
  const dx = Math.abs(ev.clientX - x0), dy = ev.clientY - y0;
  if (Math.max(dx, Math.abs(dy)) < FLICK_PX) return; // ふつうのタップ（click）
  suppressClick = true; setTimeout(() => { suppressClick = false; }, 400);
  if (dx > Math.abs(dy)) return; // 横にずれたときは何もしない
  if (state.ui.turnBack) backToTurn();
  dropRiver(t, dy < 0);
  revealTable();
}, { signal: listeners.signal });
root.addEventListener('pointercancel', () => { flick = null; }, { signal: listeners.signal });
/**
 * 操作欄に卓が隠れていたら、見える所まで動かす。手前の家の手牌の段は隠れたままにする（操作欄に大きく出ているし、
 * 余りを残しておけば操作欄の高さが変わっても画面の下から離れず、押す位置が動かない）
 */
function revealTable() {
  const wrap = root.querySelector('.table-wrap');
  const padEl = root.getElementById('pad');
  if (destroyed || !wrap || state.ui.mode !== 'river' || state.ui.selected?.tapped) return;
  const w = wrap.getBoundingClientRect();
  const by = Math.min(w.bottom - w.height * 0.11 - padEl.getBoundingClientRect().top, w.top - parseFloat(getComputedStyle(wrap).scrollMarginTop));
  if (by > 4) window.scrollBy({ top: by, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
let drag = null;          // { t, x0, y0, active, ghost, zones }
let suppressClick = false; // ドラッグの後に来る click で、タップの入力をしないように
/** 指の下にある家の手牌の欄（その家の開始時の手牌へ入れる） */
function dropHandSeat(x, y) {
  // 卓は4人ぶんの層が重なっているので、指の下の要素を全部見る
  const els = root.elementsFromPoint?.(x, y) ?? [];
  for (const el of els) { const z = el.closest?.('.hand-zone'); if (z) return Number(z.dataset.seat); }
  return null;
}
/** パレットの牌 t を、家 seat の開始時の手牌に入れる（ドラッグで手牌の欄に落としたとき） */
function dropHand(t, seat) {
  const arr = state.seats[seat].haipai ?? [];
  if (arr.length >= 13) return flash(`${state.names[seat]}の手牌（開始時）はもう13枚です。差し替えるときは手牌モードで牌をタップしてから選んでください`);
  const board = structuredClone(buildBoard());
  (board.seats[seat].haipai ??= []).push(t);
  if (remaining(t, usedCounts(board)) < 0) return flash(`${tileName(t)}はもう残っていません`);
  return commit((st) => {
    st.seats[seat].haipai = sortTiles([...(st.seats[seat].haipai ?? []), t]);
    st.ui.flashAfter = `${st.names[seat]}の手牌（開始時）に${tileName(t)}を入れました（${st.seats[seat].haipai.length}/13）`;
  });
}
function dropSide(x, y) {
  const wrap = root.querySelector('.table-wrap');
  if (!wrap) return null;
  const r = wrap.getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  return x >= r.left + r.width / 2 ? 'right' : 'left';
}
function endDrag() {
  if (!drag) return;
  drag.ghost?.remove(); drag.zones?.remove();
  root.querySelectorAll('.hand-zone.drophand').forEach((z) => z.classList.remove('drophand'));
  drag = null;
}
root.addEventListener('pointerdown', (ev) => {
  suppressClick = false;
  if (!dragOn() || ev.button > 0) return;
  const pt = ev.target.closest?.('.palette.big .pt');
  if (!pt || pt.disabled) return;
  drag = { t: Number(pt.dataset.t), x0: ev.clientX, y0: ev.clientY, active: false };
  try { pt.setPointerCapture(ev.pointerId); } catch { /* 取れない環境でも root で拾える */ }
}, { signal: listeners.signal });
root.addEventListener('pointermove', (ev) => {
  if (!drag) return;
  if (!drag.active) {
    if (Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) < 8) return;
    drag.active = true;
    const g = document.createElement('div');
    g.className = 'dragghost';
    g.innerHTML = tileHTML(drag.t);
    root.getElementById('app').appendChild(g);
    drag.ghost = g;
    const z = document.createElement('div');
    z.className = 'dropzones';
    z.innerHTML = `<div class="dz left"><b>手出し</b></div><div class="dz right"><b>ツモ切り</b></div><p>${state.names[state.ui.seat]}の河へ</p>`;
    root.querySelector('.table-wrap').appendChild(z);
    drag.zones = z;
  }
  ev.preventDefault();
  drag.ghost.style.left = `${ev.clientX}px`;
  drag.ghost.style.top = `${ev.clientY}px`;
  const hs = dropHandSeat(ev.clientX, ev.clientY);
  const side = hs === null ? dropSide(ev.clientX, ev.clientY) : null;
  drag.zones.classList.toggle('on-left', side === 'left');
  drag.zones.classList.toggle('on-right', side === 'right');
  drag.zones.classList.toggle('on-hand', hs !== null);
  root.querySelectorAll('.hand-zone.drophand').forEach((z) => { if (Number(z.dataset.seat) !== hs) z.classList.remove('drophand'); });
  if (hs !== null) root.querySelector(`.hand-zone[data-seat="${hs}"]`)?.classList.add('drophand');
  drag.zones.querySelector('p').textContent = hs !== null ? `${state.names[hs]}の手牌（開始時）へ` : `${state.names[state.ui.seat]}の河へ`;
}, { signal: listeners.signal });
root.addEventListener('pointerup', (ev) => {
  if (!drag) return;
  const { t, active } = drag;
  const hs = active ? dropHandSeat(ev.clientX, ev.clientY) : null;
  const side = active && hs === null ? dropSide(ev.clientX, ev.clientY) : null;
  endDrag();
  if (!active) return; // 動かさなければ、ふつうのタップ（click）として扱う
  suppressClick = true; setTimeout(() => { suppressClick = false; }, 400);
  if (hs !== null) dropHand(t, hs);
  else if (side) dropRiver(t, side === 'right');
}, { signal: listeners.signal });
root.addEventListener('pointercancel', () => endDrag(), { signal: listeners.signal });

// ---------- 全消去は長押し（押し間違いで消さないように。途中で離すと戻る） ----------
const HOLD_MS = 1200;
let hold = null; // { p: 0〜1, dir: 1 ためる / -1 戻す, raf }
let clearedAt = 0;
function paintHold(p, holding) {
  const b = root.querySelector('[data-act="clear"]');
  if (!b) return;
  b.style.setProperty('--p', p.toFixed(3));
  b.classList.toggle('holding', holding);
  const l = b.querySelector('.hold-label');
  if (l) l.textContent = holding ? `あと${Math.max(0, (1 - p) * HOLD_MS / 1000).toFixed(1)}秒` : '全消去';
}
function runHold(dir) {
  if (!hold) hold = { p: 0 };
  hold.dir = dir;
  cancelAnimationFrame(hold.raf);
  let last = performance.now();
  const tick = (now) => {
    if (destroyed || !hold) return;
    const dt = Math.max(0, now - last); // requestAnimationFrame の時刻は押した瞬間より前のことがある
    last = Math.max(last, now);
    hold.p += dir > 0 ? dt / HOLD_MS : -dt / 300;
    if (hold.p >= 1) {
      hold = null; clearedAt = Date.now();
      commit((st) => { Object.assign(st, initial(), keepIdentity(st)); });
      flash('全消去しました（「戻す」で元に戻せます）');
      return;
    }
    if (dir < 0 && hold.p <= 0) { hold = null; paintHold(0, false); return; }
    paintHold(hold.p, dir > 0);
    hold.raf = requestAnimationFrame(tick);
  };
  hold.raf = requestAnimationFrame(tick);
}
const holdStart = () => { if (hold?.dir !== 1) runHold(1); };
const holdEnd = () => { if (hold?.dir === 1) runHold(-1); };
root.addEventListener('pointerdown', (ev) => {
  const b = ev.target.closest?.('[data-act="clear"]');
  if (!b || ev.button > 0) return;
  try { b.setPointerCapture(ev.pointerId); } catch { /* 取れない環境でも root で拾える */ }
  holdStart();
}, { signal: listeners.signal });
root.addEventListener('pointerup', holdEnd, { signal: listeners.signal });
root.addEventListener('pointercancel', holdEnd, { signal: listeners.signal });
root.addEventListener('keydown', (ev) => {
  if ((ev.key !== ' ' && ev.key !== 'Enter') || !ev.target.closest?.('[data-act="clear"]')) return;
  ev.preventDefault();
  if (!ev.repeat) holdStart();
}, { signal: listeners.signal });
root.addEventListener('keyup', (ev) => {
  if ((ev.key !== ' ' && ev.key !== 'Enter') || !ev.target.closest?.('[data-act="clear"]')) return;
  ev.preventDefault();
  holdEnd();
}, { signal: listeners.signal });

// ---------- イベント ----------
// ダイヤルを左右にドラッグして回す（動かしている間は描き直さず、離したときに決める）
let dialDrag = null;
root.addEventListener('pointerdown', (ev) => {
  const arc = ev.target.closest?.('[data-dial]');
  if (!arc || ev.button > 0) return;
  const d = dialState();
  dialDrag = { arc, x0: ev.clientX, p0: d.tab === 'han' ? d.han : d.fu, n: (d.tab === 'han' ? HAN_STEPS : FU_STEPS).length, pos: null };
}, { signal: listeners.signal });
root.addEventListener('pointermove', (ev) => {
  if (!dialDrag) return;
  const dx = ev.clientX - dialDrag.x0;
  if (dialDrag.pos == null && Math.abs(dx) < 6) return;
  if (dialDrag.pos == null) { dialDrag.arc.classList.add('drag'); try { dialDrag.arc.setPointerCapture(ev.pointerId); } catch { /* 無くても動く */ } }
  dialDrag.pos = Math.max(-0.4, Math.min(dialDrag.n - 0.6, dialDrag.p0 - dx / 34));
  dialDrag.arc.style.setProperty('--pos', String(dialDrag.pos));
}, { signal: listeners.signal });
const dialEnd = () => {
  if (!dialDrag) return;
  const { pos, n } = dialDrag;
  dialDrag = null;
  if (pos == null) return;
  suppressClick = true;
  const d = dialState();
  d[d.tab] = Math.max(0, Math.min(n - 1, Math.round(pos)));
  render();
};
root.addEventListener('pointerup', dialEnd, { signal: listeners.signal });
root.addEventListener('pointercancel', dialEnd, { signal: listeners.signal });

const pressEnd = () => { pressing = false; clearTimeout(pressTimer); setTimeout(settle, 0); };
root.addEventListener('pointerdown', () => { pressing = true; clearTimeout(pressTimer); }, { signal: listeners.signal });
// 指を離してからクリックになるまでに間があるので、クリックが来ないときだけ時間で終わりにする。画面の外で離すこともあるので window で拾う
window.addEventListener('pointerup', () => { if (pressing) { clearTimeout(pressTimer); pressTimer = setTimeout(pressEnd, 350); } }, { signal: listeners.signal });
window.addEventListener('pointercancel', pressEnd, { signal: listeners.signal });
root.addEventListener('focusout', () => setTimeout(settle, 0), { signal: listeners.signal });
root.addEventListener('input', (ev) => { if (ev.target.dataset?.bind) typing = ev.target; }, { signal: listeners.signal });
root.addEventListener('click', (ev) => {
  pressEnd();
  // ボタンを押しても入力欄から抜けない端末がある。先に抜けて、入力した値を確定する
  if (!isField(ev.target)) activeField()?.blur();
}, { capture: true, signal: listeners.signal });

root.addEventListener('click', (ev) => {
  if (suppressClick) { suppressClick = false; ev.stopPropagation(); return; }
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const a = el.dataset.act;
  const v = el.dataset.v;
  const seat = Number(el.dataset.seat);
  const idx = Number(el.dataset.idx);
  switch (a) {
    case 'pal': tapPalette(Number(el.dataset.t)); return revealTable();
    case 'pickseat': return focus(Number(v), state.ui.mode === 'result' || state.ui.mode === 'win' || state.ui.mode === 'dora' || state.ui.mode === 'ura' ? 'river' : state.ui.mode);
    case 'tsumokiri': {
      // ツモ牌をそのまま切る（ツモ牌の小さな牌を狙ってタップしなくてよいように）
      const pd = state.ui.pendingDraw;
      const drawnEl = pd && root.querySelector(`[data-act="cut"][data-seat="${pd.seat}"][data-drawn="1"]`);
      if (!drawnEl) return flash('先にパレットでツモ牌を選んでください');
      drawnEl.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
      return;
    }
    case 'wintile': {
      ev.stopPropagation();
      const t = Number(el.dataset.t);
      const drawn = el.dataset.drawn === '1';
      return commit((st) => {
        st.result.winTile = t;
        if (drawn) st.ui.pendingDraw = null;
        st.ui.flashAfter = `和了牌を${tileName(t)}にしました（今の手牌に${tileName(t)}をツモって和了。違うときは別の牌をタップ）`;
      });
    }
    case 'zone': {
      // 河・手牌の何もない所をタップ：その家に視点を移して、その場所の編集に入る
      const zone = el.dataset.zone;
      // ツモ牌を選んで切る牌を待っている家の手牌の隙間：手牌の編集に切り替えない（ツモ切りの押し損ねで開かないように）
      if (zone === 'hand' && state.ui.pendingDraw && state.ui.pendingDraw.seat === seat && cutMode(seat)) {
        return flash('ツモ切りは「ツモ切り」ボタンか、右端のツモ牌をタップしてください');
      }
      const mode = zone === 'hand' ? (state.ui.seat === seat && state.ui.mode === 'meld' ? 'meld' : 'hand') : 'river';
      if (state.ui.seat === seat && state.ui.mode === mode) return;
      return focus(seat, mode);
    }
    case 'center': return focus(state.ui.seat, state.ui.mode === 'ura' ? 'ura' : 'dora');
    case 'rinsert': state.ui.riverInsert = state.ui.riverInsert === v ? null : v; state.ui.riverMove = null; return render();
    case 'rmove': {
      const sel = state.ui.selected;
      if (!sel) return;
      state.ui.riverMove = state.ui.riverMove?.kind === v ? null : { kind: v, seat: sel.seat, idx: sel.idx };
      state.ui.riverInsert = null;
      return render();
    }
    case 'clearhaipai': {
      const seat = state.ui.seat;
      if (!v) { state.ui.confirmClearHaipai = seat; return render(); }
      if (v === 'no') { state.ui.confirmClearHaipai = null; return render(); }
      return commit((st) => {
        // 副露に使った牌も開始時の手牌から出ているので、副露もまとめて消す（鳴かれた牌は相手の河に普通の牌として残す）
        const b = st.seats[seat];
        // 写真から入れた家：ふつうは副露と終局の手牌（写真のとおり）を残し、開始時の手牌だけ消す。
        // 「写真の手牌・副露も消す」（v === 'all'）を選んだときは、写真から入れた分もまとめて消す
        const photo = keepsFinal(b);
        const keep = photo && v !== 'all';
        const nMeld = keep ? 0 : b.melds.length;
        b.haipai = [];
        if (!keep) {
          b.hand = []; b.melds = []; delete b.handGuessed;
          for (const sb of st.seats) for (const r of sb.river) if (r.calledBy === seat) delete r.calledBy;
        }
        st.ui.selectedHand = null; st.ui.selectedMeld = null; st.ui.confirmClearHaipai = null; st.ui.pendingDraw = null;
        st.ui.pick = null; st.ui.pendingOwn = []; st.ui.meldTarget = null; st.ui.meldPending = null; st.ui.callWindow = null;
        st.ui.mode = 'hand'; st.ui.handTarget = 'haipai';
        st.ui.flashAfter = photo && !keep
          ? `${st.names[seat]}の手牌（写真の手牌${nMeld ? `・副露${nMeld}つ` : ''}も含む）をすべて消しました。パレットで開始時の手牌を13枚選んでください（「戻す」で元に戻せます）`
          : `${st.names[seat]}の開始時の手牌${nMeld ? `と副露${nMeld}つ` : ''}を消しました。パレットで13枚選び直してください（「戻す」で元に戻せます）`;
      });
    }
    case 'delhand': return commit((st) => { const sh = st.ui.selectedHand; handArrOf(st, sh.seat).splice(sh.idx, 1); st.ui.selectedHand = null; });
    case 'htarget': state.ui.handTarget = v; state.ui.selectedHand = null; return render();
    case 'mode': return focus((v === 'river' && state.ui.mode !== 'river' ? turnSeat() : null) ?? state.ui.seat, v, { selected: v === 'river' ? state.ui.selected : null });
    case 'nexttg': state.ui.nextFlag = v; return render();
    case 'otherdraw': state.ui.otherDraw = !state.ui.otherDraw; state.ui.pendingDraw = null; return render();
    case 'callsheet': state.ui.callSheet = !state.ui.callSheet; return render();
    case 'moreriver': state.ui.moreRiver = !state.ui.moreRiver; return render();
    case 'closesel': backToTurn(); return render();
    case 'handme': return focus(state.me, 'hand');
    case 'showmore': return root.querySelector('.more')?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    case 'showissues': return root.querySelector('div.issues')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    case 'lasttg': return commit((st) => { const r = st.seats[st.ui.callWindow.from].river[st.ui.callWindow.idx]; r.tsumogiri = r.tsumogiri === true ? undefined : true; });
    case 'quickcall': {
      const o = uiOptions[Number(v)];
      if (!o) return;
      // 手牌のある家のチー・ポンは、続けて切る牌を手牌から選ぶ（鳴きと打牌を一緒に確定する）
      if (o.kind !== 'daiminkan' && hasStartHand(o.seat)) return focus(o.seat, 'meld', { meldTarget: { from: o.from, idx: o.idx }, meldPending: { ...o, back: state.ui.seat } });
      return commit((st) => {
        addCall(st, o.seat, o.from, o.idx, o.kind, o.own);
        Object.assign(st.ui, { callWindow: null, pendingDraw: null, riichiNext: false, pick: null, selected: null, turnBack: null, seat: o.seat, mode: 'river' });
        st.ui.flashAfter = `${st.names[o.seat]}が${CALL_NAME[o.kind]}しました`;
      });
    }
    case 'quickcancel': return focus(state.ui.meldPending?.back ?? state.ui.seat, 'river');
    case 'withdraw': state.ui.withDraw = !state.ui.withDraw; state.ui.pendingDraw = null; return render();
    case 'cut': {
      ev.stopPropagation();
      // 副露の入力中に他家の手牌をタップ：鳴く家をその家に変える（選んだ鳴く牌はそのまま）
      if (state.ui.mode === 'meld' && seat !== state.ui.seat) {
        const target = state.ui.meldTarget && state.ui.meldTarget.from !== seat ? state.ui.meldTarget : null;
        return focus(seat, 'meld', { meldTarget: target });
      }
      const key = el.dataset.key;
      // 鳴きに使う牌を選ぶ（切った直後に、鳴く家の手牌をタップ）／槓に使う牌を選ぶ
      const picking = callPickable(seat) || (state.ui.kanPick && state.ui.pendingDraw && state.ui.pendingDraw.seat === seat);
      if (picking && key) {
        const cur = state.ui.pick && state.ui.pick.seat === seat ? state.ui.pick.keys : [];
        const keys = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
        if (state.ui.seat !== seat) return focus(seat, 'river', { pick: { seat, keys } });
        state.ui.pick = { seat, keys };
        return render();
      }
      if (!cutMode(seat)) return focus(seat, 'river');
      const pd = state.ui.pendingDraw && state.ui.pendingDraw.seat === seat ? state.ui.pendingDraw.tile : undefined;
      if (pd === undefined && expectsDraw(seat)) return flash('先にパレットでツモ牌を選んでください（鳴くなら、使う牌をタップ）');
      const tile = Number(el.dataset.t);
      const drawn = el.dataset.drawn === '1';
      if (!drawn && state.seats[seat].river.some((r) => r.riichi)) return flash('立直後は手出しできません。ツモった牌をタップしてください');
      { const full = riverFullError(seat); if (full) return flash(full); }
      const riichi = state.ui.riichiNext;
      return commit((st) => {
        st.ui.pendingDraw = null; // commit の前に消すと、「戻す」で戻らない
        st.ui.riichiNext = false;
        const b = st.seats[seat];
        const afterRiichi = b.river.some((r) => r.riichi);
        const rt = { tile, tsumogiri: drawn };
        if (pd !== undefined) rt.draw = pd;
        if (riichi && !afterRiichi) rt.riichi = true;
        b.river.push(rt);
        moveFinalHand(b, pd !== undefined ? [pd] : [], [tile]);
        st.ui.selected = null; // 手牌から切る入力では、切った牌を選択状態にしない（操作欄を短く保つ）
        // 切った直後は鳴きを受け付ける。手番どおりに進めるなら、卓は下家に回す
        st.ui.callWindow = { from: seat, idx: b.river.length - 1 };
        if (st.ui.autoAdvance) st.ui.seat = (seat + 1) % 4;
      });
    }
    case 'unk': {
      // 手牌の「?」：ツモ牌が入っていない巡を順に選んで、パレットで埋めてもらう
      ev.stopPropagation();
      if (usesFinal(state.seats[seat])) {
        Object.assign(state.ui, { seat, mode: 'river', fillFinal: seat, selected: null, riverInsert: null, pendingDraw: null, meldPending: null, meldTarget: null, pick: null });
        render();
        return flash(`${state.names[seat]}の手牌が${handLimit(seat) - state.seats[seat].hand.length}枚足りません。副露を消したばかりなら、鳴き直すと元に戻ります（鳴いた牌の分）。終局のときに手の中にあった牌が足りないなら、パレットで選んでください`);
      }
      const turns = missingDrawTurns(buildBoard(), undefined, true)[seat];
      if (!turns.river.length) {
        return flash(turns.kan ? '槓の前のツモ牌が入っていません。副露の槓をタップして「槓の前のツモ」を入れてください'
          : 'この「?」はツモの抜けではなく、鳴き・槓に使った牌が手牌にないために出ています。入力チェックのエラーを確認してください');
      }
      const i = turns.river[0];
      Object.assign(state.ui, { seat, mode: 'river', selected: { seat, idx: i }, riverInsert: 'draw', fillingUnknown: true, pendingDraw: null, meldPending: null, meldTarget: null, pick: null });
      render();
      return flash(`${state.names[seat]}の${i + 1}打目の前にツモった牌を、パレットで選んでください${turns.river.length > 1 ? `（抜けは${turns.river.length}か所）` : ''}`);
    }
    case 'riichinext': state.ui.riichiNext = !state.ui.riichiNext; return render();
    case 'dragmode': {
      state.ui.dragMode = !state.ui.dragMode;
      render();
      // 卓が見える位置まで動かす（下には大きいパレットが出る）
      if (state.ui.dragMode) { const w = root.querySelector('.table-wrap'); if (w) window.scrollBy({ top: w.getBoundingClientRect().top - 70, behavior: 'smooth' }); }
      return;
    }
    case 'autoadv': state.ui.autoAdvance = !state.ui.autoAdvance; return render();
    case 'clearpick': state.ui.pick = null; return render();
    case 'meldreset': state.ui.pick = null; state.ui.meldTarget = null; state.ui.pendingOwn = []; state.ui.meldPending = null; state.ui.afterPick = null; state.ui.extFrom = null; return render();
    case 'extfrom': state.ui.extFrom = v === '' ? null : (state.ui.extFrom === Number(v) ? null : Number(v)); return render();
    case 'meldcut': {
      ev.stopPropagation();
      const o = state.ui.meldPending;
      if (!o || seat !== o.seat) return;
      const tile = Number(el.dataset.t);
      return commit((st) => {
        addCall(st, o.seat, o.from, o.idx, o.kind, o.own);
        const b = st.seats[o.seat];
        b.river.push({ tile, tsumogiri: false }); // 鳴いた直後はツモがないので手出し
        moveFinalHand(b, [], [tile]); // 鳴きに使った牌は commit が副露の差で手牌から抜く
        if (st.ui.pendingDraw && st.ui.pendingDraw.seat === o.seat) st.ui.flashAfter = `鳴いたので、選んでいたツモ（${tileName(st.ui.pendingDraw.tile)}）は取り消しました`;
        st.ui.meldPending = null; st.ui.meldTarget = null; st.ui.pick = null; st.ui.pendingOwn = [];
        st.ui.pendingDraw = null; st.ui.mode = 'river'; st.ui.selected = null;
        st.ui.callWindow = { from: o.seat, idx: b.river.length - 1 };
        st.ui.seat = st.ui.autoAdvance ? (o.seat + 1) % 4 : o.seat;
      });
    }
    case 'mpick': {
      ev.stopPropagation();
      if (seat !== state.ui.seat) return focus(seat, 'meld', { meldTarget: state.ui.meldTarget });
      const key = el.dataset.key;
      // チー・ポン・明槓にツモ牌は使えない（鳴くときはツモらない）。ツモ牌を使えるのは暗槓・加槓だけ
      if (key === 'd' && state.ui.meldTarget) return flash('ツモ牌はチー・ポンに使えません。鳴いたらツモはないので、ツモ牌は取り消されます');
      const cur = state.ui.pick && state.ui.pick.seat === seat ? state.ui.pick.keys : [];
      state.ui.pick = { seat, keys: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key] };
      return render();
    }
    case 'meldconfirm': {
      const o = uiOptions[Number(v)];
      if (!o) return;
      const retro = canRetro(o.seat) && (state.seats[o.from].river[o.idx].calledBy ?? o.seat) === o.seat;
      let after = retro ? afterCallIndex(o.seat, o.from, o.idx, o.kind) : null;
      let place = o.idx;
      if (retro && state.ui.afterPick != null && !(after && after.idx === state.ui.afterPick)) {
        const p = placeForAfter(o.seat, o.from, o.idx, state.ui.afterPick, o.kind);
        if (p === null) return flash(`${state.names[o.seat]}の${state.ui.afterPick + 1}打目を鳴いた後の打牌にできる位置が、${state.names[o.from]}の河に見つかりません。各家の河の枚数（入れ忘れ・入れすぎ）を確かめてください`);
        place = p; after = { idx: state.ui.afterPick };
      }
      if (after && after.idx !== null) {
        // 前の巡の牌への鳴き：鳴いた後の打牌は、もう河にある（その打牌のツモはなかったことにする）
        const prevMeld = o.keep ? state.seats[o.seat].melds.find((m) => m.from === o.from && m.riverIndex === o.idx) : null;
        const prevAfter = prevMeld ? callFollowUp(state, o.seat, prevMeld) : -1;
        if (o.keep && after.idx === prevAfter && place === o.idx) return flash('鳴いた後の打牌は今と同じです。違う打牌を自分の河からタップしてください');
        const afterTile = state.seats[o.seat].river[after.idx]?.tile;
        commit((st) => {
          const b = st.seats[o.seat];
          b.melds = b.melds.filter((m) => !(m.from === o.from && m.riverIndex === o.idx));
          moveRiverTile(st, o.from, o.idx, place);
          const r = st.seats[o.from].river[place];
          r.calledBy = o.seat;
          b.melds.push({ kind: o.kind, from: o.from, riverIndex: place, called: r.tile, own: [...o.own] });
          const d = o.kind === 'daiminkan' ? null : b.river[after.idx];
          const dropped = d && d.draw !== undefined ? d.draw : undefined;
          if (d) { delete d.draw; d.tsumogiri = false; }
          st.ui.meldTarget = null; st.ui.pick = null; st.ui.pendingOwn = []; st.ui.callWindow = null; st.ui.meldPending = null;
          st.ui.mode = 'river'; st.ui.selected = null; st.ui.afterPick = null; st.ui.extFrom = null;
          st.ui.flashAfter = `${KIND_NAME[o.kind]}しました。${st.names[o.seat]}の${after.idx + 1}打目（${tileName(b.river[after.idx].tile)}）を鳴いた後の打牌にしました`
            + (place !== o.idx ? `。鳴かれた牌は${st.names[o.from]}の${place + 1}打目に移しました` : '')
            + (prevAfter >= 0 && prevAfter !== after.idx ? `。前に鳴いた後の打牌だった${prevAfter + 1}打目はツモが必要になります（手牌の「?」をタップして入れられます）` : '')
            + (dropped !== undefined ? `。その前のツモ（${tileName(dropped)}）は取り消しました` : '')
            + (o.kind === 'daiminkan' ? '。嶺上牌はその打牌の「ツモ」に入れてください' : '');
        });
        // 鳴いた後の打牌は手牌から切る。その牌が手の中にないと、手牌が1枚多く残るので知らせる
        const bad = currentIssues.find((i) => i.seat === o.seat && i.area === 'river' && i.index === after.idx && i.level === 'error');
        if (bad && afterTile !== undefined && o.kind !== 'daiminkan') {
          flash(`${KIND_NAME[o.kind]}しましたが、${state.names[o.seat]}の${after.idx + 1}打目（${tileName(afterTile)}）は手牌にない牌です。鳴いた後は手牌から切るので、このままでは手牌が1枚多く残ります。前の巡で${tileName(afterTile)}をツモって残していたなら、その巡を「手牌から切った」に直してください`);
        }
        return;
      }
      // チー・ポンは、続けて切る牌を手牌から選ぶ（鳴きと打牌を一度に確定し、手牌の枚数が合わない時間を作らない）
      if (o.kind !== 'daiminkan' && (state.seats[o.seat].haipai ?? []).length === 13) {
        state.ui.meldPending = o;
        return render();
      }
      return commit((st) => {
        addCall(st, o.seat, o.from, o.idx, o.kind, o.own);
        st.ui.meldTarget = null; st.ui.pick = null; st.ui.pendingOwn = []; st.ui.callWindow = null; st.ui.pendingDraw = null;
        st.ui.seat = o.seat; st.ui.mode = 'river'; // 鳴いた家が手牌から切る
        st.ui.flashAfter = o.kind === 'daiminkan' ? '明槓しました。パレットで嶺上牌を選んでください' : `${KIND_NAME[o.kind]}しました。手牌から切る牌をタップしてください`;
      });
    }
    case 'kanpick': state.ui.kanPick = !state.ui.kanPick; state.ui.pick = null; return render();
    case 'call': {
      const o = uiOptions[Number(v)];
      if (!o) return;
      const cw = state.ui.callWindow;
      if (o.kind === 'ron') {
        return commit((st) => {
          Object.assign(st.result, { kind: 'agari', winner: o.seat, from: cw.from, winTile: null });
          st.ui.callWindow = null; st.ui.seat = o.seat; st.ui.mode = 'result';
        });
      }
      if (o.kind === 'manual') {
        // 配牌が入っていない家：鳴かれた印だけ付けて、副露の牌はパレットで選ぶ
        return commit((st) => {
          st.seats[cw.from].river[cw.idx].calledBy = o.seat;
          st.ui.callWindow = null; st.ui.seat = o.seat; st.ui.mode = 'meld'; st.ui.pendingOwn = [];
        });
      }
      return commit((st) => {
        const r = st.seats[cw.from].river[cw.idx];
        r.calledBy = o.seat;
        st.seats[o.seat].melds.push({ kind: o.kind, from: cw.from, riverIndex: cw.idx, called: r.tile, own: [...o.own] });
        st.ui.callWindow = null; st.ui.pendingDraw = null; st.ui.pick = null;
        st.ui.seat = o.seat; st.ui.mode = 'river';
      });
    }
    case 'kan': {
      const o = uiOptions[Number(v)];
      const pd = state.ui.pendingDraw;
      if (!o || !pd) return;
      return commit((st) => {
        st.ui.pendingDraw = null; st.ui.kanPick = false; st.ui.pick = null;
        const b = st.seats[pd.seat];
        if (o.kind === 'ankan') b.melds.push({ kind: 'ankan', tiles: [...o.tiles], afterOwnDiscard: b.river.length, draw: pd.tile });
        else {
          b.melds.push({ kind: 'kakan', ponIndex: o.ponIndex, added: o.added, afterOwnDiscard: b.river.length, draw: pd.tile });
          st.ui.callWindow = { from: pd.seat, kakan: o.added }; // 槍槓のロンを受け付ける
        }
        st.ui.flashAfter = '槓しました。パレットで嶺上牌を選んでください';
        st.ui.mode = 'river'; st.ui.meldTarget = null;
      });
    }
    case 'tsumoagari': {
      const pd = state.ui.pendingDraw;
      if (!pd) return;
      return commit((st) => {
        st.ui.pendingDraw = null;
        Object.assign(st.result, { kind: 'agari', winner: pd.seat, from: pd.seat, winTile: pd.tile });
        st.ui.mode = 'result';
      });
    }
    case 'canceldraw': state.ui.pendingDraw = null; return render();
    case 'tgdraw': {
      const pd = state.ui.pendingDraw;
      if (!pd) return;
      return commit((st) => {
        st.ui.pendingDraw = null;
        const b = st.seats[pd.seat];
        b.river.push({ tile: pd.tile, draw: pd.tile, tsumogiri: true });
        if (st.ui.riichiNext && !b.river.some((r) => r.riichi)) b.river.at(-1).riichi = true;
        st.ui.riichiNext = false;
        if (st.ui.autoAdvance) nextTurn(st, pd.seat); else st.ui.selected = { seat: pd.seat, idx: b.river.length - 1 };
      });
    }
    case 'deldraw': return commit((st) => { const s = st.ui.selected; delete st.seats[s.seat].river[s.idx].draw; });
    case 'river': {
      ev.stopPropagation();
      // 副露の入力中：相手の河の牌をタップすると「鳴く牌」になる（視点は動かさない）
      if (state.ui.mode === 'meld') {
        if (seat === state.ui.seat) {
          if (!state.ui.meldTarget || !canRetro(seat) || state.ui.meldPending) return flash('鳴く牌は相手の河からタップしてください');
          state.ui.afterPick = state.ui.afterPick === idx ? null : idx; // 鳴いた後に切った牌を指定（もう一度タップで自動に戻す）
          return render();
        }
        if (state.seats[seat].river[idx].calledBy !== undefined && state.seats[seat].river[idx].calledBy !== state.ui.seat) return flash('その牌はもう鳴かれています');
        state.ui.meldTarget = { from: seat, idx };
        state.ui.afterPick = null;
        // 先にツモ牌を選んでいたら、鳴きの牌からは外す（ツモ牌はチー・ポンに使えない）
        if (state.ui.pick && state.ui.pick.keys.includes('d')) state.ui.pick = { ...state.ui.pick, keys: state.ui.pick.keys.filter((k) => k !== 'd') };
        return render();
      }
      // 河の牌を動かす・入れ替える：同じ家の河の行き先をタップ
      const rm = state.ui.riverMove;
      if (rm && state.ui.mode === 'river') {
        if (seat !== rm.seat) return flash(`${state.names[rm.seat]}の河の牌をタップしてください（別の家の河へは動かせません）`);
        if (idx === rm.idx) { state.ui.riverMove = null; return render(); }
        return moveInRiver(rm.kind, seat, rm.idx, idx);
      }
      // 他家の河：視点を移してその牌を選ぶ。正面の河：選択の切り替え
      if (state.ui.seat !== seat || state.ui.mode !== 'river') {
        // 手番の途中で別の家の河を直すときは、直し終わったら元の手番に戻る
        const turnBack = state.ui.turnBack ?? (state.ui.mode === 'river' && state.ui.autoAdvance ? { seat: state.ui.seat, pendingDraw: state.ui.pendingDraw } : null);
        return focus(seat, 'river', { selected: { seat, idx, tapped: true }, turnBack });
      }
      const cur = state.ui.selected;
      // 選んである牌をもう一度タップしたら選択を外す（消すのは「削除」ボタンだけ。押し間違いで消えないように）
      if (cur && cur.tapped && cur.seat === seat && cur.idx === idx) backToTurn();
      else state.ui.selected = { seat, idx, tapped: true };
      state.ui.riverInsert = null;
      return render();
    }
    case 'settg': return commit((st) => { const s = st.ui.selected; st.seats[s.seat].river[s.idx].tsumogiri = v === 'u' ? undefined : v === '1'; });
    case 'riichi': return commit((st) => {
      const s = st.ui.selected; const river = st.seats[s.seat].river;
      const on = !river[s.idx].riichi;
      river.forEach((r) => { delete r.riichi; });
      if (on) { river[s.idx].riichi = true; river.forEach((r, i) => { if (i > s.idx && r.tsumogiri !== false) r.tsumogiri = true; }); }
    });
    case 'delriver': return commit((st) => {
      const { seat: s, idx: i } = st.ui.selected;
      const r = st.seats[s].river[i];
      const by = r.calledBy;
      const melds = by === undefined ? 0 : st.seats[by].melds.length;
      const t = tileName(r.tile);
      deleteRiver(st, s, i);
      // 最後の牌を消したら、その家の番から入れ直す。途中の牌なら元の手番に戻る
      if (i < st.seats[s].river.length) backToTurn(st.ui); else st.ui.turnBack = null;
      if (by !== undefined && st.seats[by].melds.length < melds) st.ui.flashAfter = `${t}と、それを鳴いた${st.names[by]}の副露を消しました（「戻す」で元に戻せます）`;
    });
    case 'fix': {
      const is = currentIssues[Number(v)];
      if (is?.fix?.kind === 'tsumogiri') return commit((st) => { st.seats[is.fix.seat].river[is.fix.index].tsumogiri = true; });
      return;
    }
    case 'fixsticks': {
      const n = currentIssues[Number(v)]?.sticks;
      if (!n) return;
      return commit((st) => { const w = Number(st.result.winner); st.result.deltas[w] = Number(st.result.deltas[w]) + n; });
    }
    case 'fix2': {
      const f = currentIssues[Number(v)]?.fixes?.[Number(el.dataset.k)];
      if (!f) return;
      if (f.kind === 'dropturn') return commit((st) => { deleteRiver(st, f.seat, f.index); st.ui.flashAfter = `${st.names[f.seat]}の${f.index + 1}打目（ツモと打牌）を消しました`; });
      if (f.kind === 'dropdraw') {
        const r = state.seats[f.seat].river[f.index];
        const d = r.draw;
        return commit((st) => {
          const x = st.seats[f.seat].river[f.index];
          delete x.draw;
          x.tsumogiri = false; // 鳴いた後の打牌は手出し
          st.ui.flashAfter = d !== x.tile ? `ツモ（${tileName(d)}）を外しました。その牌を別の手番でツモっていたら、手牌の「?」をタップして入れてください` : 'ツモを外しました';
        });
      }
      return;
    }
    case 'unmeld': return commit((st) => {
      const sel = st.ui.selected; const r = st.seats[sel.seat].river[sel.idx];
      const by = r.calledBy;
      const i = st.seats[by].melds.findIndex((m) => m.from === sel.seat && m.riverIndex === sel.idx);
      if (i >= 0) removeCall(st, by, i); else delete r.calledBy;
      clearStaleUi(st);
    });
    case 'hand': {
      ev.stopPropagation();
      // 副露の入力中に他家の手牌をタップ：鳴く家をその家に変える（選んだ鳴く牌はそのまま）
      if (state.ui.mode === 'meld' && seat !== state.ui.seat) {
        const target = state.ui.meldTarget && state.ui.meldTarget.from !== seat ? state.ui.meldTarget : null;
        return focus(seat, 'meld', { meldTarget: target });
      }
      // 他家の手牌：視点を移して手牌の編集に入る（牌は消さない）。正面の手牌：その牌を選ぶ
      if (state.ui.seat !== seat || state.ui.mode !== 'hand') return focus(seat, 'hand');
      const sh = state.ui.selectedHand;
      if (sh && sh.seat === seat && sh.idx === idx) {
        return commit((st) => { handArrOf(st, seat).splice(idx, 1); st.ui.selectedHand = null; });
      }
      state.ui.selectedHand = { seat, idx };
      return render();
    }
    case 'meld': ev.stopPropagation(); return focus(seat, 'meld', { selectedMeld: { seat, idx } });
    case 'delmeld': return commit((st) => {
      const sm = st.ui.selectedMeld;
      const m = st.seats[sm.seat].melds[sm.idx];
      if (m && m.from !== undefined && m.kind !== 'kakan') removeCall(st, sm.seat, sm.idx); else removeMeld(st, sm.seat, sm.idx);
      clearStaleUi(st);
    });
    case 'kakan': return commit((st) => {
      const sm = st.ui.selectedMeld; const b = st.seats[sm.seat]; const pon = b.melds[sm.idx];
      const k = kindOf(pon.called);
      const red = k % 10 === 5 && k < 40 ? 51 + Math.floor(k / 10) - 1 : null;
      const added = red && remaining(red, usedCounts()) > 0 ? red : k;
      b.melds.push({ kind: 'kakan', ponIndex: sm.idx, added, afterOwnDiscard: b.river.length });
      st.ui.selectedMeld = null;
    });
    case 'meldok': return confirmMeld();
    case 'meldclear': state.ui.pendingOwn = []; return render();
    case 'ankan': state.ui.ankanNext = !state.ui.ankanNext; return render();
    case 'deldora': return commit((st) => { (el.dataset.kind === 'dora' ? st.setup.doraIndicators : st.setup.uraIndicators).splice(idx, 1); });
    case 'rkind': return commit((st) => { st.result.kind = v; });
    case 'dialtab': dialState().tab = v; return render();
    case 'dialpick': { const d = dialState(); d[d.tab] = Number(v); return render(); }
    case 'dialapply': {
      const sc = dialScore();
      return commit((st) => { st.result.points = sc.points; st.result.deltas = sc.deltas; st.ui.flashAfter = `${sc.points} と収支を入れました`; });
    }
    case 'build': return runReconstruct();
    case 'toggleissues': state.ui.issuesOpen = !state.ui.issuesOpen; return render();
    case 'goissue': {
      const is = currentIssues[Number(v)];
      if (is.seat !== undefined) state.ui.seat = is.seat;
      state.ui.mode = is.area === 'hand' || is.area === 'haipai' ? 'hand' : is.area === 'meld' ? 'meld' : is.area === 'result' ? 'result' : 'river';
      if (is.area === 'haipai') state.ui.handTarget = 'haipai';
      if (is.area === 'hand' && state.seats[is.seat]?.hand.length) state.ui.handTarget = 'hand';
      if (is.area === 'river' && is.index !== undefined && is.index < state.seats[is.seat].river.length) state.ui.selected = { seat: is.seat, idx: is.index };
    render();
      root.querySelector('.table-wrap')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    case 'copy':
      navigator.clipboard?.writeText(state.ui.output.url).then(() => flash('コピーしました'), () => flash('コピーできませんでした。下の欄から選択してコピーしてください'));
      return;
    case 'undo': return travel(history, future);
    case 'redo': return travel(future, history);
    case 'clear': if (Date.now() - clearedAt > 800) flash('全消去は、ボタンを長押ししてください'); return;
  }
}, { signal: listeners.signal });

root.addEventListener('change', (ev) => {
  if (ev.target.dataset?.act === 'akasel') {
    const on = ev.target.value === '1';
    return commit((st) => {
      st.rule = on ? { disp: '般南喰赤', aka: 1 } : { disp: '般南喰', aka: 0 };
      if (on) return;
      // 赤なしに切り替えたら、入っている赤五は普通の五に置き換える
      let n = 0;
      const fix = (t) => { if (t >= 51 && t <= 53) { n++; return kindOf(t); } return t; };
      const fixArr = (a) => { if (!a) return; for (let i = 0; i < a.length; i++) a[i] = fix(a[i]); };
      fixArr(st.setup.doraIndicators); fixArr(st.setup.uraIndicators);
      if (st.result.winTile) st.result.winTile = fix(st.result.winTile);
      for (const b of st.seats) {
        fixArr(b.haipai); fixArr(b.hand);
        for (const r of b.river) { r.tile = fix(r.tile); if (r.draw !== undefined) r.draw = fix(r.draw); }
        for (const m of b.melds) {
          if (m.called !== undefined) m.called = fix(m.called);
          if (m.added !== undefined) m.added = fix(m.added);
          if (m.draw !== undefined) m.draw = fix(m.draw);
          fixArr(m.own); fixArr(m.tiles);
        }
      }
      if (n) st.ui.flashAfter = `赤なしにしました。入っていた赤五${n}枚は普通の五に変えました`;
    });
  }
  if (ev.target.dataset?.act === 'samplesel') {
    const v = ev.target.value;
    if (v !== '') loadSample(SAMPLES[Number(v)][1]);
    return;
  }
  const el = ev.target.closest('[data-bind]');
  if (!el) return;
  typing = null;
  if (el.tagName !== 'SELECT') return commitField(el, true);
  // 選ぶ欄は、選んだらすぐに表示を合わせる（キーボードで続けて選べるように、欄に戻す）
  commitField(el, false);
  root.querySelector(`[data-bind="${el.dataset.bind}"]`)?.focus({ preventScroll: true });
}, { signal: listeners.signal });

host.__paifuEditor = { options: () => uiOptions, state: () => state, invariants: () => invariantErrors(buildBoard()) }; // 自動テスト用
state.ui.seat = turnSeat() ?? state.ui.seat; // 途中まで入れた局は、続きの家から
render();

return {
  getData: () => toData(state),
  /** 入力の途中の欄があれば、その値も局のデータに入れる（保存や画面を離れる前に呼ぶ） */
  flush: flushTyping,
  /** 局のデータを丸ごと入れ替える（写真の取り込み）。「戻す」で前の入力に戻せる */
  setData(d) { flushTyping(); history.push(JSON.stringify(state)); future.length = 0; state = fromData(d); state.ui.seat = turnSeat() ?? state.ui.seat; render(); },
  /** 局の見出しと結果の要約（一覧用） */
  summary: () => ({ label: roundLabel(state.setup), summary: resultSummary(state), kyoku: Number(state.setup.kyoku), honba: Number(state.setup.honba) }),
  /** 「天鳳形式で出力」を押した後で入力が変わっていなければ、その結果 */
  outputJson() { const o = state.ui.output; return o?.ok && o.json ? { json: o.json, randomizedSeats: o.randomizedSeats ?? [] } : null; },
  /** 天鳳JSON。出力済みならそれ、なければ組む。組めなければ error */
  buildJson() {
    const o = state.ui.output;
    if (o?.ok && o.json) return { json: o.json, randomizedSeats: o.randomizedSeats ?? [] };
    if (state.result.kind === 'none') return { error: '結果が未入力' };
    try {
      const board = buildBoard();
      // 画面の描き直しを待っている間は currentIssues が古いので、ここで確かめ直す
      if (diagnose(board, state.names).some((i) => i.level !== 'warn')) return { error: '入力に矛盾がある' };
      return { json: toTenhouJson(compose(board)), randomizedSeats: randomizedSeatsOf(board) };
    } catch (e) { return { error: e.message }; }
  },
  /** 結果から次の局のデータ（点数・局・本場を引き継いだ空の局） */
  nextData() {
    if (state.result.kind === 'none') return { error: '先に局の結果を入力してください' };
    const board = buildBoard();
    const r = state.result;
    const nx = nextRound(board.setup, { kind: r.kind, winners: r.kind === 'agari' ? [Number(r.winner)] : [], reason: r.reason, deltas: r.deltas.map(Number) }, riichiSeats(board));
    const next = initial();
    Object.assign(next, { me: state.me, names: state.names, rule: state.rule, setup: { ...nx.setup, doraIndicators: [], uraIndicators: [] } });
    return { data: toData(next), finished: nx.finished, ambiguous: nx.ambiguous, label: roundLabel(next.setup) };
  },
  flash,
  destroy() { destroyed = true; clearTimeout(pressTimer); listeners.abort(); root.innerHTML = ''; delete host.__paifuEditor; },
};
}
