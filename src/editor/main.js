import { parseTenhou, toTenhouJson, toTenhouUrl } from '../core/tenhou';
import { nextRound, riichiSeats } from '../core/game';
import tilesCss from './tiles.css?inline';
import styleCss from './style.css?inline';
import { BoardError, seededRandom, effectiveTsumogiri, knownTiles, logToBoard, reconstruct, replayTurns, sortTiles } from '../core/board';
import { kindOf, tileName } from '../core/types';
import { agariScore, FU_STEPS, HAN_STEPS } from '../core/score';
import { missingDrawTurns, diagnose, seatCounts, riverLimits } from '../core/diagnose';
import { callOptions, kanOptions } from './calls.js';
import { SAMPLE_URL, KAN_URL, RINSHAN_URL, CHANKAN_URL } from '../../test/fixtures';
const SAMPLES = [['南三局（チー・立直）', SAMPLE_URL], ['四槓子（ポン・槓）', KAN_URL], ['嶺上開花', RINSHAN_URL], ['槍槓', CHANKAN_URL]];

/**
 * 牌譜エディタを host の中（Shadow DOM）に作る。
 * opts.initial … 局のデータ（me/names/rule/setup/seats/result）。なければ空の局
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
  ui: { withDraw: true, autoAdvance: true, callWindow: null, pendingDraw: null, handTarget: 'haipai', seat: 0, mode: 'river', nextFlag: 'auto', selected: null, selectedHand: null, selectedMeld: null, riverInsert: null, pendingOwn: [], ankanNext: false, output: null },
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
const history = [];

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
function commit(fn) {
  history.push(JSON.stringify(state));
  if (history.length > 200) history.shift();
  const meldBefore = state.seats.map((b) => (usesFinalHand(b) ? meldHandTiles(b) : null));
  fn(state);
  syncFinalHandMelds(meldBefore);
  state.ui.output = null;
  if (!state.ui.keepClean) state.ui.dirty = true;
  delete state.ui.keepClean;
  const msg = state.ui.flashAfter;
  delete state.ui.flashAfter;
  render();
  changed();
  if (msg) flash(msg);
}
function undo() {
  const prev = history.pop();
  if (!prev) return;
  state = JSON.parse(prev);
  state.ui.riverMove = null;
  render();
  changed();
}

const dealer = () => state.setup.kyoku % 4;
const rel = (s) => (s - state.me + 4) % 4; // 0=自家 1=下家 2=対面 3=上家
const REL_NAME = ['自家', '下家', '対面', '上家'];
const seatLabel = (s) => `${state.names[s]}${s === dealer() ? '（親）' : ''}`;

// ---------- 残り枚数 ----------
function usedCounts(board = buildBoard()) {
  const c = new Map();
  const add = (t) => { c.set(kindOf(t), (c.get(kindOf(t)) ?? 0) + 1); if (isRed(t)) c.set(t, (c.get(t) ?? 0) + 1); };
  // 配牌の牌は、河・副露・倒した手牌のどれかと同じ牌なので二重に数えない
  knownTiles(board).forEach(add);
  state.ui.pendingOwn.forEach(add);
  if (state.ui.pendingDraw) add(state.ui.pendingDraw.tile);
  return c;
}
const akaOn = () => (state.rule?.aka ?? 1) !== 0;
const RED_OF = { 15: 51, 25: 52, 35: 53 };
// 残り枚数：赤ありなら各色の五は「赤1枚＋普通の五3枚」、赤なしなら普通の五4枚で赤は0枚
function remaining(t, c) {
  if (isRed(t)) return akaOn() ? 1 - (c.get(t) ?? 0) : 0;
  const all = c.get(kindOf(t)) ?? 0;
  if (RED_OF[t] && akaOn()) return 3 - (all - (c.get(RED_OF[t]) ?? 0));
  return 4 - all;
}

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
/** 終局の手牌の「?」に入れるときの残り枚数（開始時の手牌にある牌は、手牌に残していても卓の牌は増えない） */
function finalSlotRemaining(t) {
  const board = structuredClone(buildBoard());
  board.seats[state.ui.fillFinal].hand.push(t);
  return remaining(t, usedCounts(board)) + 1;
}
function fillFinalHand(t) {
  const seat = state.ui.fillFinal;
  const b = state.seats[seat];
  if (!usesFinalHand(b) || b.hand.length >= handLimit(seat)) { state.ui.fillFinal = null; return render(); }
  if (finalSlotRemaining(t) <= 0) return flash(`${tileName(t)}はもう残っていません`);
  commit((st) => {
    const sb = st.seats[seat];
    sb.hand = sortTiles([...sb.hand, t]);
    const left = handLimit(seat) - sb.hand.length;
    if (left <= 0) st.ui.fillFinal = null;
    st.ui.flashAfter = left > 0 ? `${st.names[seat]}の手牌に${tileName(t)}を入れました。あと${left}枚` : `${st.names[seat]}の手牌の「?」はすべて埋まりました`;
  });
}

function tapPalette(t) {
  if (state.ui.fillFinal != null) return fillFinalHand(t);
  const c = usedCounts();
  if ((fillingDraw() ? drawSlotRemaining(t) : fillingHaipai() ? haipaiSlotRemaining(t) : fillingRiver() ? riverSlotRemaining(t) : remaining(t, c)) <= 0) return flash(`${tileName(t)}はもう残っていません`);
  const { seat, mode } = state.ui;
  if (mode === 'hand' && !state.ui.selectedHand) {
    const target = state.ui.handTarget;
    const limit = target === 'haipai' ? 13 : handLimit(seat);
    if (handArr(seat).length >= limit) {
      const n = state.seats[seat].melds.filter((m) => m.kind !== 'kakan').length;
      return flash(target === 'haipai' ? '手牌（開始時）は13枚までです。差し替えるときは牌をタップしてから選んでください'
        : `倒した手牌は${limit}枚までです${n ? `（副露${n}つ）` : ''}。差し替えるときは牌をタップしてから選んでください`);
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
        if (st.ui.riverInsert === 'replace') {
          const r = b.river[sel.idx];
          r.tile = t;
          // 鳴かれた牌なら、鳴いた側の副露の牌も合わせる
          if (r.calledBy !== undefined) {
            const m = st.seats[r.calledBy].melds.find((x) => x.from === seat && x.riverIndex === sel.idx);
            if (m) m.called = t;
          }
        } else {
          const before = b.river[sel.idx];
          b.river.splice(sel.idx, 0, { tile: t, tsumogiri: (st.ui.nextFlag === 'tsumogiri' ? true : st.ui.nextFlag === 'tedashi' ? false : undefined) });
          for (const x of st.seats) for (const m of x.melds) {
            if (m.from === seat && m.riverIndex >= sel.idx) m.riverIndex++;
          }
          // 自分の槓（何打目の後か）も、前に1枚入ったぶん後ろにずらす
          for (const m of b.melds) {
            if (m.afterOwnDiscard !== undefined && m.afterOwnDiscard > sel.idx) m.afterOwnDiscard++;
          }
          if (before && before.riichi === undefined && b.river.slice(0, sel.idx).some((r) => r.riichi)) b.river[sel.idx].tsumogiri = true;
        }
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
      // 「ツモも入れる」：1回目のタップはツモ牌、2回目が捨て牌（同じ牌ならツモ切り）
      if (st.ui.withDraw && !st.ui.pendingDraw && expectsDraw(seat)) {
        st.ui.pendingDraw = { seat, tile: t };
        return;
      }
      const pd = st.ui.pendingDraw && st.ui.pendingDraw.seat === seat ? st.ui.pendingDraw.tile : undefined;
      const flag = afterRiichi ? true : pd !== undefined ? undefined : (st.ui.nextFlag === 'tsumogiri' ? true : st.ui.nextFlag === 'tedashi' ? false : undefined);
      const rt = { tile: t, tsumogiri: flag };
      if (pd !== undefined) rt.draw = pd;
      b.river.push(rt);
      st.ui.pendingDraw = null;
      st.ui.selected = { seat, idx: b.river.length - 1 };
    } else if (mode === 'hand') {
      const key = 'haipai';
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
  const r = st.seats[seat].river[idx];
  if (!r) return;
  if (r.calledBy !== undefined) {
    const by = r.calledBy;
    const mi = st.seats[by].melds.findIndex((m) => m.from === seat && m.riverIndex === idx && m.kind !== 'ankan' && m.kind !== 'kakan');
    if (mi >= 0) removeCall(st, by, mi);
  }
  st.seats[seat].river.splice(idx, 1);
  for (const b of st.seats) {
    b.melds = b.melds.map((m) => (m.from === seat && m.riverIndex > idx ? { ...m, riverIndex: m.riverIndex - 1 } : m));
  }
  // 自分の槓は「自分の何打目の後か」で持っているので、それより前の牌を消したら1つ前にずらす
  st.seats[seat].melds = st.seats[seat].melds.map((m) => (m.afterOwnDiscard !== undefined && m.afterOwnDiscard > idx ? { ...m, afterOwnDiscard: m.afterOwnDiscard - 1 } : m));
  clearStaleUi(st);
}

/** 河や副露の位置を指したままの画面の状態（鳴きの候補・選択中の牌など）を外す */
function clearStaleUi(st) {
  Object.assign(st.ui, { selected: null, selectedMeld: null, callWindow: null, meldPending: null, meldTarget: null, pick: null, pendingOwn: [], riverInsert: null, afterPick: null, extFrom: null, riverMove: null });
}

/** 鳴きの直後に鳴いた家が切った牌の、河の位置（チー・ポンは鳴いた直後、明槓は嶺上牌の後）。分からなければ -1 */
function callFollowUp(st, by, meld) {
  let steps;
  try { steps = replayTurns(buildBoard(), false); } catch { return -1; }
  const i = steps.findIndex((x) => x.kind === 'call' && x.meld === meld);
  if (i < 0) return -1;
  const d = steps.slice(i + 1).find((x) => x.kind === 'discard');
  return d && d.seat === by ? d.river : -1;
}

/**
 * チー・ポン・明槓を取り消す。配牌から入力している家は「鳴いて切る」を一度に入れているので、
 * 鳴いた直後に切った牌も河から外す（外さないと、ツモなしの打牌が残って手牌に「?」が出る）。
 */
function removeCall(st, by, mi) {
  const m = st.seats[by].melds[mi];
  // 写真から入れた家の河は写真のとおりなので、鳴いた後の打牌も残す
  const follow = (st.seats[by].haipai ?? []).length === 13 && !keepsFinal(st.seats[by]) ? callFollowUp(st, by, m) : -1;
  removeMeld(st, by, mi);
  if (follow >= 0) deleteRiver(st, by, follow);
}
/** 副露を消す（そのポンを元にした加槓も消し、相手の河の「鳴かれた」印も外す） */
function removeMeld(st, seat, idx) {
  const melds = st.seats[seat].melds;
  const m = melds[idx];
  if (m && m.from !== undefined) { const src = st.seats[m.from].river[m.riverIndex]; if (src && src.calledBy === seat) delete src.calledBy; }
  st.seats[seat].melds = melds.filter((x, i) => i !== idx && !(x.kind === 'kakan' && x.ponIndex === idx))
    .map((x) => (x.kind === 'kakan' && x.ponIndex > idx ? { ...x, ponIndex: x.ponIndex - 1 } : x));
}
function handArrOf(st, seat) {
  const b = st.seats[seat];
  if (st.ui.handTarget === 'haipai') { b.haipai ??= []; return b.haipai; }
  return b.hand;
}
function handArr(seat) {
  const b = state.seats[seat];
  return (state.ui.handTarget === 'haipai' ? b.haipai : b.hand) ?? [];
}
/**
 * 開始時の手牌と、終局の手牌（写真から入れた手牌）の両方がある家。写真に写っていなくてランダムで補った手牌は、
 * 開始時の手牌を入れ始めたら使わない（入れた配牌と食い違って、牌が足りなくなるので）
 */
function usesFinalHand(b) {
  return (b.haipai ?? []).length === 13 && b.hand.length > 0 && !b.handGuessed;
}
/** 開始時の手牌を消しても、副露と終局の手牌は残す家（写真から入れた手牌がある） */
const keepsFinal = (b) => b.hand.length > 0 && !b.handGuessed;
const finalHandOf = (b) => (b.handGuessed && (b.haipai ?? []).length > 0 ? [] : b.hand);
/** 副露に手牌から出した牌（チー・ポン・明槓の自分の牌、暗槓の4枚、加槓の1枚） */
function meldHandTiles(b) {
  return b.melds.flatMap((m) => (m.kind === 'ankan' ? m.tiles : m.kind === 'kakan' ? [m.added] : m.own));
}
/**
 * 終局の手牌がある家で副露を消した・入れたとき：消した副露の牌は手牌に戻し、入れた副露の牌は手牌から抜く。
 * 終局の手牌は写真に写っていた「副露していない牌」なので、副露を直しても手牌と副露を合わせた牌は変わらない。
 */
function syncFinalHandMelds(before) {
  state.seats.forEach((b, s) => {
    if (!before[s] || !usesFinalHand(b)) return;
    const after = meldHandTiles(b);
    const added = [...after];
    const removed = [];
    for (const t of before[s]) { const i = added.indexOf(t); if (i >= 0) added.splice(i, 1); else removed.push(t); }
    if (!added.length && !removed.length) return;
    moveFinalHand(b, removed, added);
  });
}
/** 終局の手牌がある家で、さらに手番を進めたとき（ツモ gain・切った牌や鳴きに使った牌 lose）、終局の手牌も同じだけ動かす */
function moveFinalHand(b, gain, lose) {
  if (!usesFinalHand(b)) return;
  const h = [...b.hand, ...gain];
  for (const t of lose) { const i = h.indexOf(t); if (i >= 0) h.splice(i, 1); }
  b.hand = sortTiles(h);
}
/** 手の中にない牌を切った分だけ、手牌が多く残っている枚数（開始時の手牌がある家だけ） */
function handOver(seat) {
  if (!hasStartHand(seat)) return 0;
  const sh = shownHand(seat);
  if (sh.kind !== 'current') return 0;
  return Math.max(0, sh.tiles.length - handLimit(seat));
}
function handLimit(seat) {
  return 13 - 3 * state.seats[seat].melds.filter((m) => m.kind !== 'kakan').length;
}

/** その家に視点を移して、指定した場所の編集に入る（牌を消したりはしない） */
function focus(seat, mode, extra = {}) {
  state.ui.seat = seat;
  state.ui.mode = mode;
  state.ui.fillFinal = null;
  state.ui.pendingOwn = [];
  state.ui.ankanNext = false;
  state.ui.riverInsert = null;
  state.ui.selectedHand = null;
  state.ui.selectedMeld = null;
  state.ui.pick = null;
  state.ui.meldTarget = null;
  state.ui.meldPending = null;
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
function flash(msg) { flashMsg = msg; render(); setTimeout(() => { if (destroyed) return; flashMsg = ''; render(); }, 2600); }

function buildBoard() {
  const r = state.result;
  const deltas = r.deltas.map(Number);
  const raw = r.kind === 'agari'
    ? ['和了', deltas, [Number(r.winner), Number(r.from), Number(r.winner), r.points, ...r.yaku.split('\n').map((s) => s.trim()).filter(Boolean)]]
    : [r.reason || '流局', deltas];
  if (r.kind === 'none') {
    return {
      meta: { title: ['', ''], names: state.names, rule: state.rule ?? { disp: '般南喰赤', aka: 1 } },
      setup: { ...state.setup, kyoku: Number(state.setup.kyoku), honba: Number(state.setup.honba), kyotaku: Number(state.setup.kyotaku), scores: state.setup.scores.map(Number) },
      seats: state.seats.map((b) => ({ haipai: b.haipai ?? [], river: b.river, melds: b.melds, hand: finalHandOf(b) })),
      result: { raw: [], kind: 'ryukyoku' },
      winTile: undefined,
    };
  }
  return {
    meta: { title: ['', ''], names: state.names, rule: state.rule ?? { disp: '般南喰赤', aka: 1 } },
    setup: { ...state.setup, kyoku: Number(state.setup.kyoku), honba: Number(state.setup.honba), kyotaku: Number(state.setup.kyotaku), scores: state.setup.scores.map(Number) },
    seats: state.seats.map((b) => ({ haipai: b.haipai ?? [], river: b.river, melds: b.melds, hand: finalHandOf(b) })),
    result: r.kind === 'agari'
      ? { raw, kind: 'agari', winner: Number(r.winner), from: Number(r.from) }
      : { raw, kind: 'ryukyoku' },
    winTile: r.kind === 'agari' && Number(r.winner) === Number(r.from) ? r.winTile ?? undefined : undefined,
  };
}

/** 種を変えて2回組み、配牌かツモが変わる家＝ランダムで補った家 */
function randomizedSeatsOf(board) {
  const a = reconstruct(board, { random: seededRandom(1) }, state.names);
  const b = reconstruct(board, { random: seededRandom(2) }, state.names);
  const key = (log, s) => JSON.stringify([log.seats[s].haipai, log.seats[s].take]);
  return [0, 1, 2, 3].filter((s) => key(a, s) !== key(b, s));
}

function runReconstruct() {
  try {
    const board = buildBoard();
    const log = reconstruct(board, {}, state.names);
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
let tableAngle = 0; // 入力中の家が手前に来るように卓を回す（前回からの最短回転）

function targetAngle() {
  return -SEAT_ROT[rel(state.ui.seat)];
}
function updateAngle() {
  const target = targetAngle();
  let delta = ((target - tableAngle) % 360 + 540) % 360 - 180;
  tableAngle += delta;
}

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
    const label = !state.ui.withDraw ? '＋' : state.ui.pendingDraw && state.ui.pendingDraw.seat === s ? '打' : expectsDraw(s) ? 'ツモ' : '打';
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

/**
 * 今の手牌（配牌＋入れたツモ−捨てた牌−鳴き・槓に使った牌）。ツモ待ちの牌は含めない。
 * ツモを入れていない巡がある家は、手の中の分からない牌の数を unknown で返す。
 */
function currentHand(seat) {
  const b = state.seats[seat];
  // 写真から入れた局：終局の手牌が分かっているので、ツモが入っていなくても今の手牌はそれ（ツモの中身は計算で決まる）
  if (usesFinalHand(b)) return { tiles: sortTiles([...b.hand]), unknown: Math.max(0, handLimit(seat) - b.hand.length) };
  const hand = [...(b.haipai ?? [])];
  let unknown = 0;
  const gain = [];
  const lose = [];
  for (const r of b.river) { if (r.draw !== undefined) gain.push(r.draw); lose.push(r.tile); }
  for (const m of b.melds) {
    if (m.kind === 'ankan') { lose.push(...m.tiles); if (m.draw !== undefined) gain.push(m.draw); }
    else if (m.kind === 'kakan') { lose.push(m.added); if (m.draw !== undefined) gain.push(m.draw); }
    else lose.push(...m.own);
  }
  hand.push(...gain);
  for (const t of lose) {
    const i = hand.indexOf(t);
    if (i >= 0) hand.splice(i, 1); else unknown++; // ツモ未入力の巡で引いた牌
  }
  const expected = handLimit(seat);
  unknown = Math.max(0, expected - hand.length);
  return { tiles: sortTiles(hand), unknown };
}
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
  const r = state.seats[cw.from].river[cw.idx];
  if (!r || r.calledBy !== undefined) return '';
  const others = [1, 2, 3].map((k) => (cw.from + k) % 4);
  const rons = others.map((y) => {
    uiOptions.push({ kind: 'ron', seat: y });
    return `<button data-act="call" data-v="${uiOptions.length - 1}" class="ron">${state.names[y]}がロン</button>`;
  }).join('');
  return `<div class="callbox"><div class="seg"><small>${state.names[cw.from]}の ${tileHTML(r.tile, 'mini')}：</small>${rons}</div>
    <div class="seg"><small>鳴くなら「副露」、なければ次の家のツモをパレットで選ぶ</small></div></div>`;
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
      <div class="seg"><button data-act="meldreset">やり直し</button><button data-act="mode" data-v="river">やめる</button></div></div>`;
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
  if (editing) return { kind: 'haipai', tiles: b.haipai ?? [] };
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
  if (shown.kind === 'haipai' && b.melds.length) return `${hand}${empty}<small class="meldnote">局の開始時の手牌（副露は表示しません）</small>`;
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
  return `<div class="layer ${active ? 'active' : ''}" style="transform:rotate(${SEAT_ROT[rel(s)]}deg)">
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
  return `<div class="center ${editing ? 'editing' : ''}" data-act="center" style="transform:translate(-50%,-50%) rotate(${-tableAngle}deg)">
    <div class="kyoku">${KYOKU[st.kyoku]}</div>
    <div class="sub">${st.honba}本場 供託${st.kyotaku}</div>
    <div class="dora">${st.doraIndicators.map((t) => tileHTML(t, 'mini')).join('') || '<span class="tile mini ghost"><span class="face"></span></span><small>ドラ</small>'}</div>
    ${st.uraIndicators.length ? `<div class="dora ura">${st.uraIndicators.map((t) => tileHTML(t, 'mini')).join('')}</div>` : ''}
  </div>`;
}

let currentIssues = [];
let currentCounts = [];

function issuesHTML() {
  const errors = currentIssues.filter((i) => i.level !== 'warn');
  const warns = currentIssues.filter((i) => i.level === 'warn');
  const warnHTML = warns.map((i) => `<button class="issue warn" data-act="goissue" data-v="${currentIssues.indexOf(i)}">${i.message}</button>`).join('');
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
 * 河の牌に「その巡のツモ」を後から入れるときの残り枚数。後で切った・手に残った牌をツモに入れても
 * 卓の牌は増えないので、実際に入れた場合の数え方で残りを出す（「?」を埋めるときに必要）
 */
function drawSlotRemaining(t) {
  const sel = state.ui.selected;
  const board = structuredClone(buildBoard());
  board.seats[sel.seat].river[sel.idx].draw = t;
  return remaining(t, usedCounts(board)) + 1;
}
/**
 * 開始時の手牌を入れ直しているとき：副露に使った牌や手出しした牌は、もともと手牌にあった牌なので、
 * 開始時の手牌に入れても全体の枚数は増えない。その牌もパレットで選べるように、入れたと仮定して数える。
 */
function haipaiSlotRemaining(t) {
  const { seat, selectedHand } = state.ui;
  const board = structuredClone(buildBoard());
  const arr = board.seats[seat].haipai ?? (board.seats[seat].haipai = []);
  if (selectedHand && selectedHand.seat === seat) arr[selectedHand.idx] = t; else arr.push(t);
  return remaining(t, usedCounts(board)) + 1;
}
/**
 * 河に置くときの残り枚数。開始時の手牌にある牌を、その家の河に置いても卓の牌は増えない
 * （例：配牌の西を切った打牌を入れ忘れていた）。その牌もパレットで選べるように、置いたと仮定して数える。
 */
function riverSlotRemaining(t) {
  const { seat, selected: sel, riverInsert } = state.ui;
  const board = structuredClone(buildBoard());
  const river = board.seats[seat].river;
  if (sel && sel.seat === seat && riverInsert === 'replace' && river[sel.idx]) river[sel.idx] = { ...river[sel.idx], tile: t };
  else if (sel && sel.seat === seat && riverInsert === 'before') river.splice(sel.idx, 0, { tile: t });
  else river.push({ tile: t });
  return remaining(t, usedCounts(board)) + 1;
}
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
  const drawSlot = fillingDraw();
  const haipaiSlot = !drawSlot && fillingHaipai();
  const riverSlot = !drawSlot && !haipaiSlot && fillingRiver();
  const big = dragOn();
  return `<div class="palette ${big ? 'big' : ''}">${PALETTE.map((row) => `<div class="prow">${row.filter((t) => akaOn() || !isRed(t)).map((t) => {
    const n = state.ui.fillFinal != null ? finalSlotRemaining(t) : drawSlot ? drawSlotRemaining(t) : haipaiSlot ? haipaiSlotRemaining(t) : riverSlot ? riverSlotRemaining(t) : remaining(t, c);
    return `<button class="pt ${n <= 0 ? 'none-left' : ''}" data-act="pal" data-t="${t}" ${n <= 0 ? 'disabled' : ''}>${tileHTML(t)}<i>${n}</i></button>`;
  }).join('')}</div>`).join('')}</div>`;
}

function contextHTML() {
  const { mode, seat, selected } = state.ui;
  const b = state.seats[seat];
  if (mode === 'river') {
    const r = selected && state.seats[selected.seat].river[selected.idx];
    const afterRiichi = b.river.some((x) => x.riichi);
    const pending = state.ui.pendingDraw && state.ui.pendingDraw.seat === seat ? state.ui.pendingDraw.tile : null;
    return `<div class="ctx">
      ${cutMode(seat) ? '' : `      <div class="seg">次に置く牌：
        <button data-act="nexttg" data-v="auto" class="${state.ui.nextFlag === 'auto' && !afterRiichi ? 'on' : ''}">自動</button>
        <button data-act="nexttg" data-v="tedashi" class="${state.ui.nextFlag === 'tedashi' && !afterRiichi ? 'on' : ''}">手出し</button>
        <button data-act="nexttg" data-v="tsumogiri" class="${state.ui.nextFlag === 'tsumogiri' || afterRiichi ? 'on' : ''}">ツモ切り</button>
        ${afterRiichi ? '<small>立直後はツモ切り</small>' : ''}
      </div>`}
      ${callPanelHTML()}
      <div class="seg"><button data-act="dragmode" class="${state.ui.dragMode ? 'on' : ''}">ドラッグで置く</button>${state.ui.dragMode ? '<small>大きいパレットの牌を卓へ：右半分ならツモ切り、左半分なら手出し。家の手牌の欄に落とすと開始時の手牌に入る</small>' : ''}</div>
      <div class="seg"><button data-act="withdraw" class="${state.ui.withDraw ? 'on' : ''}">ツモも入れる</button>
        <button data-act="autoadv" class="${state.ui.autoAdvance ? 'on' : ''}">手番どおりに進める</button>
        ${cutMode(seat) ? '<button data-act="mode" data-v="meld" class="primary">副露</button>' : ''}
        ${cutMode(seat) ? (pending
          ? `ツモ ${tileHTML(pending, 'mini')} → <button data-act="tsumokiri" class="primary big">ツモ切り</button> か、<b>手牌から切る牌をタップ</b>
             <button data-act="riichinext" class="${state.ui.riichiNext ? 'on' : ''}">立直して切る</button>
             <button data-act="tsumoagari">このツモで和了</button><button data-act="canceldraw">取消</button>`
          : expectsDraw(seat) ? '<small>パレットでツモ牌を選び、手牌から切る牌をタップ</small>'
            : `<small>鳴いた直後なのでツモなし。手牌から切る牌をタップ</small> <button data-act="riichinext" class="${state.ui.riichiNext ? 'on' : ''}">立直して切る</button>`)
        : state.ui.withDraw ? (pending
          ? `ツモ ${tileHTML(pending, 'mini')} → 捨て牌を選ぶ <button data-act="tgdraw">ツモ切り</button><button data-act="canceldraw">取消</button>`
          : expectsDraw(seat) ? '<small>パレットでツモ牌 → 捨て牌の順に選ぶ（同じ牌ならツモ切り）</small>' : '<small>鳴いた直後なのでツモなし。捨て牌を選ぶ</small>')
          : '<small>オンにすると、毎巡のツモ牌を入れて手牌から切る入力になります</small>'}</div>
      ${r ? `<div class="seg">選択中 ${tileHTML(r.tile, 'mini')}（${state.names[selected.seat]} ${selected.idx + 1}打目）
        <button data-act="settg" data-v="0" class="${r.tsumogiri === false ? 'on' : ''}">手出し</button>
        <button data-act="settg" data-v="1" class="${r.tsumogiri === true ? 'on' : ''}">ツモ切り</button>
        <button data-act="settg" data-v="u" class="${r.tsumogiri === undefined ? 'on' : ''}">不明</button>
        <button data-act="riichi" class="${r.riichi ? 'on' : ''}">立直（横）</button></div>
        <div class="seg">この手番のツモ：${r.draw !== undefined ? tileHTML(r.draw, 'mini') : '<small>未入力</small>'}
        <button data-act="rinsert" data-v="draw" class="${state.ui.riverInsert === 'draw' ? 'on' : ''}">${r.draw !== undefined ? 'ツモを変える' : 'ツモを入れる'}</button>
        ${r.draw !== undefined ? '<button data-act="deldraw">ツモを消す</button>' : ''}</div>
        <div class="seg"><button data-act="rinsert" data-v="replace" class="${state.ui.riverInsert === 'replace' ? 'on' : ''}">差し替え</button>
        <button data-act="rinsert" data-v="before" class="${state.ui.riverInsert === 'before' ? 'on' : ''}">この前に1枚入れる</button>
        <button data-act="delriver">削除</button>
        ${state.ui.riverInsert ? `<small>パレットで牌を選ぶ</small>` : ''}</div>
        <div class="seg"><button data-act="rmove" data-v="move" class="${state.ui.riverMove?.kind === 'move' ? 'on' : ''}">別の巡目へ動かす</button>
        <button data-act="rmove" data-v="swap" class="${state.ui.riverMove?.kind === 'swap' ? 'on' : ''}">別の牌と入れ替える</button>
        ${state.ui.riverMove ? `<small>${state.ui.riverMove.kind === 'move' ? '置きたい巡目の牌をタップ（その位置に入り、間の牌は1つずつずれます）' : '入れ替える相手の牌をタップ'}</small>` : ''}</div>
        ${r.calledBy !== undefined ? (() => { const m = state.seats[r.calledBy].melds.find((x) => x.from === selected.seat && x.riverIndex === selected.idx); return `<div class="seg"><small>${state.names[r.calledBy]}が${m ? KIND_NAME[m.kind] : '鳴'}した牌</small><button data-act="unmeld">この副露を取り消す</button></div>`; })() : ''}` : cutMode(seat) ? '' : '<p class="hint">パレットで捨てた順に置きます。河の牌をタップすると、手出し/ツモ切り・立直・差し替え・挿入ができます</p>'}
    </div>`;
  }
  if (mode === 'hand') {
    const sh = state.ui.selectedHand;
    const arr = b.haipai ?? [];
    return `<div class="ctx">
      <div class="seg"><b>${state.names[seat]}の手牌（局の開始時） ${arr.length}/13</b>
      ${sh && arr[sh.idx] !== undefined ? `選択中 ${tileHTML(arr[sh.idx], 'mini')} <button data-act="delhand">削除</button><small>パレットで選ぶと差し替え</small>`
        : `<small>${arr.length >= 13 ? '13枚そろいました。牌をタップすると差し替え・削除できます' : 'パレットで13枚選ぶ。牌をタップすると差し替え・削除'}</small>`}</div>
      ${arr.length > 0 ? (state.ui.confirmClearHaipai === seat
        ? `<div class="seg"><small>${state.names[seat]}の開始時の手牌${arr.length}枚${b.melds.length && !keepsFinal(b) ? `と副露${b.melds.length}つ` : ''}をすべて消します（河${keepsFinal(b) ? '・副露・写真の手牌' : ''}はそのまま）</small><button class="danger" data-act="clearhaipai" data-v="yes">すべて消す</button><button data-act="clearhaipai" data-v="no">やめる</button></div>`
        : `<div class="seg"><button data-act="clearhaipai">この家の手牌をすべて消す</button></div>`) : ''}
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
  return agariScore({ han: HAN_STEPS[d.han], fu: FU_STEPS[d.fu], winner: Number(r.winner), from: Number(r.from), dealer: st.kyoku % 4, honba: Number(st.honba) || 0, kyotaku: Number(st.kyotaku) || 0 });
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
  afterCallCache = null;
  uiOptions = [];
  const MODES = [['river', '河'], ['meld', '副露'], ['hand', '手牌'], ['dora', 'ドラ'], ['ura', '裏ドラ'], ['result', '結果']];
  const mode = state.ui.mode === 'win' ? 'result' : state.ui.mode;
  const board = buildBoard();
  save(); // 視点や選択もリロード後に戻せるように保存する
  const resultEntered = state.result.kind !== 'none';
  currentIssues = diagnose(board, state.names, { resultEntered });
  currentCounts = seatCounts(board);
  updateAngle();

  const app = root.getElementById('app');
  if (!root.getElementById('table')) {
    app.innerHTML = `<header id="hdr"></header><div id="setup"></div>
      <div class="table-wrap"><div id="table"></div></div><div id="dock"></div>`;
  }
  root.getElementById('hdr').innerHTML = `<h1>牌譜の入力</h1>
    <div class="tools"><button data-act="undo" ${history.length ? '' : 'disabled'}>戻す</button><select data-act="samplesel" aria-label="サンプル"><option value="">サンプル</option>${SAMPLES.map(([n], i) => `<option value="${i}">${n}</option>`).join('')}</select><button data-act="clear" class="hold" title="長押しで全消去"><span class="hold-fill" aria-hidden="true"></span><span class="hold-label">全消去</span></button></div>`;
  root.getElementById('setup').innerHTML = setupHTML();
  const table = root.getElementById('table');
  table.style.transform = `rotate(${tableAngle}deg)`;
  table.innerHTML = [0, 1, 2, 3].map(layerHTML).join('') + centerHTML();
  const seatTab = (s) => {
    const bad = currentIssues.some((i) => i.seat === s && i.level !== 'warn');
    return `<button data-act="pickseat" data-v="${s}" class="${state.ui.seat === s ? 'on' : ''} ${bad ? 'ng' : ''}">${windOf(s)} ${state.names[s]}<small>${REL_NAME[rel(s)]}</small></button>`;
  };
  root.getElementById('dock').innerHTML = `
    <div class="tabs seats">${[0, 1, 2, 3].map(seatTab).join('')}</div>
    <div class="tabs modes">${MODES.map(([k, v]) => `<button data-act="mode" data-v="${k}" class="${mode === k ? 'on' : ''}">${v}</button>`).join('')}</div>
    ${mode === 'result' ? resultHTML() : contextHTML()}
    ${(mode !== 'result' || state.ui.mode === 'win') ? paletteHTML() : ''}
    ${issuesHTML()}
    ${!resultEntered ? '<p class="hint gohint">結果（和了／流局）を入力すると出力できます。入力途中の河の枚数差はエラーにしません</p>' : ''}
    <button class="go" data-act="build" ${currentIssues.some((i) => i.level !== 'warn') || !resultEntered ? 'disabled' : ''}>天鳳形式で出力<small>未入力の配牌・ツモはランダムで補います</small></button>
    ${outputHTML()}
    ${flashMsg ? `<div class="flash ${dragOn() ? 'top' : ''}">${flashMsg}</div>` : ''}`;
  root.getElementById('dock').classList.toggle('bigpal', dragOn());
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
  if (afterRiichi && !tsumogiri) return flash('立直後は手出しできません。右半分へ落としてツモ切りにしてください');
  const pd = state.ui.pendingDraw && state.ui.pendingDraw.seat === seat ? state.ui.pendingDraw.tile : undefined;
  const riichi = !!state.ui.riichiNext && !afterRiichi;
  const name = state.names[seat];
  if (cutMode(seat)) {
    // 開始時の手牌がある家：ツモ切りは「その牌をツモって切る」、手出しは「手牌からその牌を切る」
    if (tsumogiri && !expectsDraw(seat)) return flash('鳴いた直後なのでツモはありません。手牌から切る牌を左半分へ落としてください');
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
  // 河だけ記録する家：その家の河の最後に足す（家は動かさない）
  state.ui.pendingDraw = null; state.ui.riichiNext = false;
  return commit((st) => {
    const rt = { tile: t, tsumogiri };
    if (st.ui.withDraw && tsumogiri) rt.draw = t; else if (pd !== undefined) rt.draw = pd;
    if (riichi) rt.riichi = true;
    st.seats[seat].river.push(rt);
    st.ui.selected = { seat, idx: st.seats[seat].river.length - 1 }; st.ui.riverInsert = null; st.ui.callWindow = null;
    st.ui.flashAfter = `${name}の${st.seats[seat].river.length}打目：${tileName(t)}を${tsumogiri ? 'ツモ切り' : '手出し'}`;
  });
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

root.addEventListener('click', (ev) => {
  if (suppressClick) { suppressClick = false; ev.stopPropagation(); return; }
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const a = el.dataset.act;
  const v = el.dataset.v;
  const seat = Number(el.dataset.seat);
  const idx = Number(el.dataset.idx);
  switch (a) {
    case 'pal': return tapPalette(Number(el.dataset.t));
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
        // 写真から入れた家：副露と終局の手牌は写真のとおりなので残し、開始時の手牌だけ消す
        const keep = keepsFinal(b);
        const nMeld = keep ? 0 : b.melds.length;
        b.haipai = [];
        if (!keep) {
          b.hand = []; b.melds = [];
          for (const sb of st.seats) for (const r of sb.river) if (r.calledBy === seat) delete r.calledBy;
        }
        st.ui.selectedHand = null; st.ui.selectedMeld = null; st.ui.confirmClearHaipai = null; st.ui.pendingDraw = null;
        st.ui.pick = null; st.ui.pendingOwn = []; st.ui.meldTarget = null; st.ui.meldPending = null; st.ui.callWindow = null;
        st.ui.mode = 'hand'; st.ui.handTarget = 'haipai';
        st.ui.flashAfter = `${st.names[seat]}の開始時の手牌${nMeld ? `と副露${nMeld}つ` : ''}を消しました。パレットで13枚選び直してください（「戻す」で元に戻せます）`;
      });
    }
    case 'delhand': return commit((st) => { const sh = st.ui.selectedHand; (st.ui.handTarget === 'haipai' ? st.seats[sh.seat].haipai : st.seats[sh.seat].hand).splice(sh.idx, 1); st.ui.selectedHand = null; });
    case 'htarget': state.ui.handTarget = v; state.ui.selectedHand = null; return render();
    case 'mode': return focus(state.ui.seat, v, { selected: v === 'river' ? state.ui.selected : null });
    case 'nexttg': state.ui.nextFlag = v; return render();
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
      state.ui.pendingDraw = null;
      state.ui.riichiNext = false;
      return commit((st) => {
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
      if (usesFinalHand(state.seats[seat])) {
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
        const r = st.seats[o.from].river[o.idx];
        r.calledBy = o.seat;
        const b = st.seats[o.seat];
        b.melds = b.melds.filter((m) => !(m.from === o.from && m.riverIndex === o.idx));
        b.melds.push({ kind: o.kind, from: o.from, riverIndex: o.idx, called: r.tile, own: [...o.own] });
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
        const r = st.seats[o.from].river[o.idx];
        r.calledBy = o.seat;
        st.seats[o.seat].melds = st.seats[o.seat].melds.filter((m) => !(m.from === o.from && m.riverIndex === o.idx));
        st.seats[o.seat].melds.push({ kind: o.kind, from: o.from, riverIndex: o.idx, called: r.tile, own: [...o.own] });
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
      state.ui.pendingDraw = null;
      state.ui.kanPick = false;
      state.ui.pick = null;
      return commit((st) => {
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
      state.ui.pendingDraw = null;
      return commit((st) => {
        Object.assign(st.result, { kind: 'agari', winner: pd.seat, from: pd.seat, winTile: pd.tile });
        st.ui.mode = 'result';
      });
    }
    case 'canceldraw': state.ui.pendingDraw = null; return render();
    case 'tgdraw': {
      const pd = state.ui.pendingDraw;
      if (!pd) return;
      state.ui.pendingDraw = null;
      return commit((st) => {
        const b = st.seats[pd.seat];
        b.river.push({ tile: pd.tile, draw: pd.tile, tsumogiri: true });
        st.ui.selected = { seat: pd.seat, idx: b.river.length - 1 };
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
      if (state.ui.seat !== seat || state.ui.mode !== 'river') return focus(seat, 'river', { selected: { seat, idx, tapped: true } });
      const cur = state.ui.selected;
      // 選んである牌をもう一度タップしたら削除（置いた直後の自動選択は数えない。間違えたら「戻す」）
      if (cur && cur.tapped && cur.seat === seat && cur.idx === idx) return commit((st) => { deleteRiver(st, seat, idx); });
      state.ui.selected = { seat, idx, tapped: true };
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
    case 'delriver': return commit((st) => { deleteRiver(st, st.ui.selected.seat, st.ui.selected.idx); });
    case 'fix': {
      const is = currentIssues[Number(v)];
      if (is?.fix?.kind === 'tsumogiri') return commit((st) => { st.seats[is.fix.seat].river[is.fix.index].tsumogiri = true; });
      return;
    }
    case 'fix2': {
      const f = currentIssues[Number(v)]?.fixes?.[Number(el.dataset.k)];
      if (!f) return;
      if (f.kind === 'dropturn') return commit((st) => { deleteRiver(st, f.seat, f.index); }, `${state.names[f.seat]}の${f.index + 1}打目（ツモと打牌）を消しました`);
      if (f.kind === 'dropdraw') {
        const r = state.seats[f.seat].river[f.index];
        const d = r.draw;
        return commit((st) => {
          const x = st.seats[f.seat].river[f.index];
          delete x.draw;
          x.tsumogiri = false; // 鳴いた後の打牌は手出し
        }, d !== r.tile ? `ツモ（${tileName(d)}）を外しました。その牌を別の手番でツモっていたら、手牌の「?」をタップして入れてください` : 'ツモを外しました');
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
    case 'undo': return undo();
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
  const path = el.dataset.bind.split('.');
  commit((st) => {
    let o = st;
    for (const k of path.slice(0, -1)) o = o[k];
    const last = path.at(-1);
    o[last] = el.type === 'number' || el.tagName === 'SELECT' ? Number(el.value) : el.value;
  });
}, { signal: listeners.signal });

host.__paifuEditor = { options: () => uiOptions, state: () => state }; // 自動テスト用
render();

return {
  getData: () => toData(state),
  setData(d) { state = fromData(d); history.length = 0; render(); },
  /** 局の見出しと結果の要約（一覧用） */
  summary: () => ({ label: roundLabel(state.setup), summary: resultSummary(state), kyoku: Number(state.setup.kyoku), honba: Number(state.setup.honba) }),
  /** 「天鳳形式で出力」を押した後で入力が変わっていなければ、その結果 */
  outputJson() { const o = state.ui.output; return o?.ok && o.json ? { json: o.json, randomizedSeats: o.randomizedSeats ?? [] } : null; },
  /** 天鳳JSON。出力済みならそれ、なければ組む。組めなければ error */
  buildJson() {
    const o = state.ui.output;
    if (o?.ok && o.json) return { json: o.json, randomizedSeats: o.randomizedSeats ?? [] };
    if (state.result.kind === 'none') return { error: '結果が未入力' };
    if (currentIssues.some((i) => i.level !== 'warn')) return { error: '入力に矛盾がある' };
    try {
      const board = buildBoard();
      return { json: toTenhouJson(reconstruct(board, {}, state.names)), randomizedSeats: randomizedSeatsOf(board) };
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
  destroy() { destroyed = true; listeners.abort(); root.innerHTML = ''; delete host.__paifuEditor; },
};
}
