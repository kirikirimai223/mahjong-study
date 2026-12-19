// Miai風の解析画面（守備・攻撃の表）で使う計算。画面に依らない部分
import { MIAI_POINTS, type MiaiEval, type NagaDecision } from './naga';

/** 6段階の内訳の合計 */
export const sum = (v: number[]) => v.reduce((s, x) => s + x, 0);
/** 列ごとの内訳を、段階ごとに足す（null の列は飛ばす） */
export function addCols(cols: (number[] | null)[]): number[] {
  const out = [0, 0, 0, 0, 0, 0];
  for (const c of cols) if (c) c.forEach((v, i) => { out[i] += v; });
  return out;
}
/** 放銃したときの失点の見込み（放銃率×打点の合計）。ほぼ放銃しない（合計1%未満）なら 0 */
export function dealInCost(cols: (number[] | null)[]): number {
  const all = addCols(cols);
  if (sum(all) < 0.01) return 0;
  return all.reduce((s, v, i) => s + v * MIAI_POINTS[i], 0);
}

/** 率の書き方（Miai と同じく、1%未満は「<1%」） */
export const rate = (v: number | null | undefined) => (v == null ? '―' : v < 0.005 ? '<1%' : `${Math.round(v * 100)}%`);
/** 期待値の書き方（E[V]）：小数1桁、符号つき（0 は符号なし） */
export function evText(v: number): string {
  const t = Math.round(Math.abs(v) * 10);
  return `${t === 0 ? '' : v < 0 ? '−' : '+'}${(t / 10).toFixed(1)}`;
}
/** 第一候補との期待値の差（損）の書き方：▲1.2 */
export const lossText = (v: number) => `▲${(Math.round(Math.abs(v) * 10) / 10).toFixed(1)}`;

/** 決まった行数に絞る。実際に選んだものが入っていなければ、最後の行をそれにする */
function keepReal(keys: string[], n: number, real: string): string[] {
  const top = keys.slice(0, n);
  if (keys.includes(real) && !top.includes(real)) top[top.length - 1] = real;
  return top;
}

/** 守備の表の行：手牌の牌を、放銃の失点の見込みが小さい順（同じなら選ぶ確率が高い順） */
export function defenceRows(m: MiaiEval, n = 5): string[] {
  const keys = Object.keys(m.def).sort((a, b) => dealInCost(m.def[a]) - dealInCost(m.def[b]) || (m.p[b] ?? 0) - (m.p[a] ?? 0));
  return keepReal(keys, n, m.real);
}
/** 攻撃の表の行：選ぶ確率が1%以上のものを高い順、その後は総合和了率の高い順 */
export function attackRows(m: MiaiEval, n = 3): string[] {
  const total = (k: string) => sum(addCols(m.atk[k]));
  const keys = Object.keys(m.atk);
  const likely = keys.filter((k) => (m.p[k] ?? 0) >= 0.01).sort((a, b) => (m.p[b] ?? 0) - (m.p[a] ?? 0));
  const rest = keys.filter((k) => !likely.includes(k)).sort((a, b) => total(b) - total(a));
  return keepReal([...likely, ...rest], n, m.real);
}

/** Miai風の画面で使うタイプ：選んだタイプに Miai の詳しい評価があればそれ、無ければ最初にあるもの。どれにも無ければ -1 */
export function miaiType(d: NagaDecision | undefined, type: number): number {
  if (!d?.miai) return -1;
  if (d.miai[type]) return type;
  return d.miai.findIndex(Boolean);
}

/**
 * 開いている内訳：どの表（def 守備・atk 攻撃・both 両方）の、どの行（選択肢）の、どの列か（null は列の合計）。
 * both は、一致・不一致のカードを押したとき（Miai と同じく、その手の総合放銃率と総合和了率を両方の表で開く）
 */
export type Zoom = { kind: 'def' | 'atk' | 'both'; key: string; col: number | null };
/** 一致・不一致のカードを押したとき：その手の合計を両方の表で開く。同じカードをもう一度押したら閉じる */
export const cardZoom = (cur: Zoom | null, key: string): Zoom | null => (cur?.kind === 'both' && cur.key === key ? null : { kind: 'both', key, col: null });

/** 押しても次の手番へ進まないもの（ボタン・リンク・入力・開いた内訳など） */
const NOT_BLANK = 'button, a, select, input, textarea, label, summary, [role="dialog"]';
/**
 * Miai と同じく、卓やMiai風の評価欄の何もないところを押したら次の手番へ進むか。
 * 文字を選んでいる途中（範囲を選んだ）ときは進まない
 */
export function isBlankTap(target: { closest(sel: string): unknown } | null, selecting = false): boolean {
  if (!target || selecting) return false;
  return !target.closest(NOT_BLANK) && !!target.closest('.rtable, .miai-look');
}

/** 槓の判断の行（いつもの表示）：選ぶ確率が高い順に3つまで（0.5%未満は出さない。実際の手は必ず入れる）。loss は第一候補との期待値の差 */
export function kanChoices(m: MiaiEval, n = 3): { key: string; p: number; ev: number | null; loss: number | null }[] {
  const keys = Object.keys(m.p).sort((a, b) => (m.p[b] ?? 0) - (m.p[a] ?? 0)).filter((k) => (m.p[k] ?? 0) >= 0.005 || k === m.real);
  const top = m.ev[m.pick];
  return keepReal(keys, n, m.real).map((key) => {
    const ev = m.ev[key] ?? null;
    return { key, p: m.p[key] ?? 0, ev, loss: ev != null && top != null && key !== m.pick ? ev - top : null };
  });
}
