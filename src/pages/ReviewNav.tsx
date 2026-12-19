import type { ReactNode } from 'react';
import { IconNext, IconNextMiss, IconNextOwn, IconNextRound, IconPrev, IconPrevMiss, IconPrevOwn, IconPrevRound } from '../components/icons';
// 振り返りの局面の切り替え（NAGAの解析画面に寄せた操作）
//   外から順に：前後の局／AIと違う打牌・鳴き／自分の打牌・鳴き判断／1手ずつ
//   上のバーに、AIと違った局面の印（打・鳴）を、実際の選択の評価で色分けして並べる

export type Mark = { i: number; kind: '打' | '鳴' | '槓'; p: number | null };
type R = { id: string; kyoku: number; honba: number };

/** 実際の選択の評価（AIがその手を選ぶ割合）で色を変える。赤いほどAIが選ばない手 */
export function sevColor(p: number | null | undefined) {
  if (p == null) return '#94a3b8';
  if (p < 0.05) return '#e11d48';
  if (p < 0.2) return '#f97316';
  if (p < 0.4) return '#eab308';
  return '#84cc16';
}

export function ReviewNav({ count, curIndex, go, marks, own, rounds, roundId, toRound, onSummary, children }: {
  children?: ReactNode; count: number; curIndex: number; go: (i: number) => void;
  marks: Mark[]; own: number[]; rounds: R[]; roundId: string; toRound: (r: R, end?: boolean) => void;
  /** 対局のまとめを開く（局の並びの最後の「結果」と、最後の局の「次局」の代わりに出す） */
  onSummary?: () => void;
}) {
  const here = rounds.findIndex((r) => r.id === roundId);
  const prevR = here > 0 ? rounds[here - 1] : undefined;
  const nextR = here >= 0 ? rounds[here + 1] : undefined;
  const last = Math.max(0, count - 1);
  const pos = (i: number) => `${last ? (i / last) * 100 : 0}%`;
  const before = (list: number[]) => [...list].reverse().find((i) => i < curIndex);
  const after = (list: number[]) => list.find((i) => i > curIndex);
  const mi = marks.map((m) => m.i);
  const prevMiss = before(mi); const nextMiss = after(mi);
  const prevOwn = before(own); const nextOwn = after(own);
  const btn = (label: ReactNode, sub: string, aria: string, onClick: (() => void) | null, cls = '') => (
    <button className={cls} aria-label={aria} disabled={!onClick} onClick={onClick ?? undefined}>{label}<small>{sub}</small></button>
  );
  return (
    <div className="card rv-nav">
      {(rounds.length > 1 || onSummary) && (
        <div className="rv-rounds">
          {rounds.map((r) => (
            <button key={r.id} className={r.id === roundId ? 'on' : ''} onClick={() => r.id !== roundId && toRound(r)}>{shortRound(r)}</button>
          ))}
          {/* 対局のまとめ（半荘の結果）は、どの局からでも開ける */}
          {onSummary && <button className="gs" onClick={onSummary}>結果</button>}
        </div>
      )}
      <div className="rv-bar">
        <div className="rv-marks">
          {marks.map((m) => (
            <button key={m.i} className={`mk ${m.i === curIndex ? 'on' : ''}`} style={{ left: pos(m.i), background: sevColor(m.p) }}
              onClick={() => go(m.i)} aria-label={`${m.kind}：AIと違う局面`} title={m.p == null ? '' : `実際の選択 ${Math.round(m.p * 100)}%`}>{m.kind}</button>
          ))}
        </div>
        <div className="rv-ticks">{own.map((i) => <span key={i} style={{ left: pos(i) }} />)}</div>
        <input type="range" min={0} max={last} value={curIndex} onChange={(e) => go(Number(e.target.value))} aria-label="局面" />
      </div>
      <div className="rv-btns">
        {btn(<IconPrevRound />, '前局', '前の局', prevR ? () => toRound(prevR) : null, 'r')}
        {btn(<IconPrevMiss />, '違う', '前のAIと違う局面', prevMiss != null ? () => go(prevMiss) : null, 'm')}
        {btn(<IconPrevOwn />, '自分', '前の自分の判断', prevOwn != null ? () => go(prevOwn) : null, 'o')}
        {btn(<IconPrev />, '1手', '前', curIndex > 0 ? () => go(curIndex - 1) : null, 's')}
        {btn(<IconNext />, '1手', '次', curIndex < last ? () => go(curIndex + 1) : null, 's')}
        {btn(<IconNextOwn />, '自分', '次の自分の判断', nextOwn != null ? () => go(nextOwn) : null, 'o')}
        {btn(<IconNextMiss />, '違う', '次のAIと違う局面', nextMiss != null ? () => go(nextMiss) : null, 'm')}
        {nextR || !onSummary || here < 0 ? btn(<IconNextRound />, '次局', '次の局', nextR ? () => toRound(nextR) : null, 'r') : btn(<IconNextRound />, '結果', '対局のまとめ', onSummary, 'r gs')}
      </div>
      {children}
    </div>
  );
}

/** 局の短い名前（東1、東4-3 など） */
function shortRound(r: R) {
  return `${'東南西北'[Math.floor(r.kyoku / 4)] ?? ''}${(r.kyoku % 4) + 1}${r.honba ? `-${r.honba}` : ''}`;
}
