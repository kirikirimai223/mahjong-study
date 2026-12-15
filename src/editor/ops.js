// 牌譜エディタの、局のデータを書き換える操作（画面の状態 ui には触れない）。
// 画面の操作はここの関数を通して局のデータを変え、変えたあとは afterEdit で「手牌と副露を合わせた牌は変わらない」を守る。
// 同じ関数を自動テスト（test/editorOps.test.ts）からも使い、操作を無作為に繰り返しても約束が崩れないかを確かめる。
import { replayTurns, sortTiles } from '../core/board';
import { meldHandTiles, usesFinalHand } from '../core/tiles';

/** 写真から入れた家で、終局の手牌を使う家（ランダムで補った手牌は、開始時の手牌を入れたら使わない） */
export const usesFinal = (b) => usesFinalHand(b) && !b.handGuessed;
/** 開始時の手牌を消しても、副露と終局の手牌は残す家（写真から入れた手牌がある） */
export const keepsFinal = (b) => b.hand.length > 0 && !b.handGuessed;
/** 盤面に渡す終局の手牌 */
export const finalHandOf = (b) => (b.handGuessed && (b.haipai ?? []).length > 0 ? [] : b.hand);

/** 局のデータ（エディタの state）から、core が読む盤面を作る */
export function boardOf(st) {
  const r = st.result;
  const meta = { title: ['', ''], names: st.names, rule: st.rule ?? { disp: '般南喰赤', aka: 1 } };
  const setup = { ...st.setup, kyoku: Number(st.setup.kyoku), honba: Number(st.setup.honba), kyotaku: Number(st.setup.kyotaku), scores: st.setup.scores.map(Number) };
  const seats = st.seats.map((b) => ({ haipai: b.haipai ?? [], river: b.river, melds: b.melds, hand: finalHandOf(b) }));
  if (r.kind === 'none') return { meta, setup, seats, result: { raw: [], kind: 'ryukyoku' }, winTile: undefined };
  const deltas = (r.deltas ?? [0, 0, 0, 0]).map(Number);
  const raw = r.kind === 'agari'
    ? ['和了', deltas, [Number(r.winner), Number(r.from), Number(r.winner), r.points ?? '', ...(r.yaku ?? '').split('\n').map((s) => s.trim()).filter(Boolean)]]
    : [r.reason || '流局', deltas];
  return {
    meta, setup, seats,
    result: r.kind === 'agari' ? { raw, kind: 'agari', winner: Number(r.winner), from: Number(r.from) } : { raw, kind: 'ryukyoku' },
    winTile: r.kind === 'agari' && Number(r.winner) === Number(r.from) ? r.winTile ?? undefined : undefined,
  };
}

/** 終局の手牌がある家で手番を進めたとき（ツモ gain・切った牌 lose）、終局の手牌も同じだけ動かす */
export function moveFinalHand(b, gain, lose) {
  if (!usesFinal(b)) return;
  const h = [...b.hand, ...gain];
  for (const t of lose) { const i = h.indexOf(t); if (i >= 0) h.splice(i, 1); }
  b.hand = sortTiles(h);
}

/** 操作の前に取っておくもの（afterEdit に渡す） */
export const beforeEdit = (st) => st.seats.map((b) => (usesFinal(b) ? meldHandTiles(b.melds) : null));
/**
 * 操作のあと：終局の手牌がある家で副露を消した・入れたなら、消した副露の牌は手牌に戻し、入れた副露の牌は手牌から抜く。
 * 終局の手牌は「副露していない牌」なので、副露を直しても手牌と副露を合わせた牌は変わらない。
 */
export function afterEdit(st, before) {
  st.seats.forEach((b, s) => {
    if (!before[s] || !usesFinal(b)) return;
    const added = [...meldHandTiles(b.melds)];
    const removed = [];
    for (const t of before[s]) { const i = added.indexOf(t); if (i >= 0) added.splice(i, 1); else removed.push(t); }
    if (added.length || removed.length) moveFinalHand(b, removed, added);
  });
}

/** 副露を消す（そのポンを元にした加槓も消し、相手の河の「鳴かれた」印も外す） */
export function removeMeld(st, seat, idx) {
  const melds = st.seats[seat].melds;
  const m = melds[idx];
  if (m && m.from !== undefined) { const src = st.seats[m.from].river[m.riverIndex]; if (src && src.calledBy === seat) delete src.calledBy; }
  st.seats[seat].melds = melds.filter((x, i) => i !== idx && !(x.kind === 'kakan' && x.ponIndex === idx))
    .map((x) => (x.kind === 'kakan' && x.ponIndex > idx ? { ...x, ponIndex: x.ponIndex - 1 } : x));
}
/** 鳴きの直後に鳴いた家が切った牌の、河の位置（チー・ポンは鳴いた直後、明槓は嶺上牌の後）。分からなければ -1 */
export function callFollowUp(st, by, meld) {
  let steps;
  try { steps = replayTurns(boardOf(st), false); } catch { return -1; }
  const i = steps.findIndex((x) => x.kind === 'call' && x.meld === meld);
  if (i < 0) return -1;
  const d = steps.slice(i + 1).find((x) => x.kind === 'discard');
  return d && d.seat === by ? d.river : -1;
}
/**
 * チー・ポン・明槓を取り消す。配牌から入力している家は「鳴いて切る」を一度に入れているので、
 * 鳴いた直後に切った牌も河から外す（外さないと、ツモなしの打牌が残って手牌に「?」が出る）。
 * 写真から入れた家の河は写真のとおりなので、鳴いた後の打牌も残す。
 */
export function removeCall(st, by, mi) {
  const m = st.seats[by].melds[mi];
  const follow = (st.seats[by].haipai ?? []).length === 13 && !keepsFinal(st.seats[by]) ? callFollowUp(st, by, m) : -1;
  removeMeld(st, by, mi);
  if (follow >= 0) deleteRiver(st, by, follow);
}
/** 河の牌を消す（鳴かれた牌なら副露も消し、後ろの牌を指す副露・槓の位置を詰める） */
export function deleteRiver(st, seat, idx) {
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
}
/** 河の idx 打目の前に1枚入れる（後ろの牌を指す副露・槓の位置をずらす） */
export function insertRiver(st, seat, idx, rt) {
  const b = st.seats[seat];
  const before = b.river[idx];
  b.river.splice(idx, 0, rt);
  for (const x of st.seats) for (const m of x.melds) {
    if (m.from === seat && m.riverIndex >= idx) m.riverIndex++;
  }
  // 自分の槓（何打目の後か）も、前に1枚入ったぶん後ろにずらす
  for (const m of b.melds) {
    if (m.afterOwnDiscard !== undefined && m.afterOwnDiscard > idx) m.afterOwnDiscard++;
  }
  if (before && before.riichi === undefined && b.river.slice(0, idx).some((r) => r.riichi)) b.river[idx].tsumogiri = true;
}
/** 河の牌を差し替える（鳴かれた牌なら、鳴いた側の副露の牌も合わせる） */
export function replaceRiver(st, seat, idx, t) {
  const r = st.seats[seat].river[idx];
  if (!r) return;
  r.tile = t;
  if (r.calledBy !== undefined) {
    const m = st.seats[r.calledBy].melds.find((x) => x.from === seat && x.riverIndex === idx);
    if (m) m.called = t;
  }
}
/** チー・ポン・明槓を入れる（同じ牌を指す副露があれば置き換える） */
export function addCall(st, by, from, idx, kind, own) {
  const r = st.seats[from].river[idx];
  r.calledBy = by;
  st.seats[by].melds = st.seats[by].melds.filter((m) => !(m.from === from && m.riverIndex === idx));
  st.seats[by].melds.push({ kind, from, riverIndex: idx, called: r.tile, own: [...own] });
}
