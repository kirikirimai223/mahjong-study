import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconNext, IconNextMiss, IconNextOwn, IconNextRound, IconPause, IconPlay, IconPrev, IconPrevMiss, IconPrevOwn, IconPrevRound } from '../components/icons';
import { END_KINDS } from '../lib/nagaLook';
// 振り返りの局面の切り替え（NAGAの解析画面に寄せた操作）
//   外から順に：前後の局／AIと違う打牌・鳴き／自分の打牌・鳴き判断／1手ずつ
//   上のバーに、AIと違った局面の印（打・鳴）を、実際の選択の評価で色分けして並べる

const GRAPH_KEY = 'review:graph';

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

export function ReviewNav({ count, curIndex, go, marks, own, rounds, roundId, toRound, onSummary, children, graph, play = false, roundsTarget }: {
  children?: ReactNode; count: number; curIndex: number; go: (i: number) => void;
  marks: Mark[]; own: number[]; rounds: R[]; roundId: string; toRound: (r: R, end?: boolean) => void;
  /** 対局のまとめを開く（局の並びの最後の「結果」と、最後の局の「次局」の代わりに出す） */
  onSummary?: () => void;
  /** 局面ごとの終局の見込み [和了, 放銃, 横移動, 流局]（表示：NAGA風。あればスライダーの上に積み上げのグラフを出す） */
  graph?: (number[] | null)[];
  /** 真ん中に自動で送るボタン（再生）を出す（表示：NAGA風） */
  play?: boolean;
  /** 局の並び（とグラフ・結果）を別の場所に出す（NAGA風で画面1枚に収めるため、下の欄へ移す）。null の間は出さない */
  roundsTarget?: HTMLElement | null;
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
  // 自動で送る：1秒ごとに1手進め、最後の局面で止まる
  const [playing, setPlaying] = useState(false);
  const running = play && playing && curIndex < last;
  useEffect(() => {
    if (!running) return;
    const t = setTimeout(() => go(curIndex + 1), 1000);
    return () => clearTimeout(t);
  }, [running, curIndex, go]);
  // 終局の見込みのグラフは、ふだんは閉じておく（開いたかどうかは端末に覚える）
  const hasGraph = !!graph && graph.some(Boolean);
  const [graphOpen, setGraphOpen] = useState(() => { try { return localStorage.getItem(GRAPH_KEY) === '1'; } catch { return false; } });
  const toggleGraph = () => setGraphOpen((v) => { try { localStorage.setItem(GRAPH_KEY, v ? '0' : '1'); } catch { /* 覚えられなくても動く */ } return !v; });
  const btn = (label: ReactNode, sub: string, aria: string, onClick: (() => void) | null, cls = '') => (
    <button className={cls} aria-label={aria} disabled={!onClick} onClick={onClick ?? undefined}>{label}<small>{sub}</small></button>
  );
  const roundsRow = (rounds.length > 1 || onSummary || hasGraph) ? (
        <div className="rv-rounds">
          {rounds.map((r) => (
            <button key={r.id} className={r.id === roundId ? 'on' : ''} onClick={() => r.id !== roundId && toRound(r)}>{shortRound(r)}</button>
          ))}
          <span className="rv-end">
            {hasGraph && <button className={`gt ${graphOpen ? 'on' : ''}`} onClick={toggleGraph} aria-expanded={graphOpen} aria-label="終局の見込みのグラフ">グラフ{graphOpen ? '▴' : '▾'}</button>}
            {/* 対局のまとめ（半荘の結果）は、どの局からでも開ける */}
            {onSummary && <button className="gs" onClick={onSummary}>結果</button>}
          </span>
        </div>
      ) : null;
  return (
    <div className="card rv-nav">
      {roundsTarget === undefined && roundsRow}
      {roundsTarget && roundsRow && createPortal(roundsRow, roundsTarget)}
      <div className="rv-bar">
        <div className="rv-marks">
          {marks.map((m) => (
            <button key={m.i} className={`mk ${m.i === curIndex ? 'on' : ''}`} style={{ left: pos(m.i), background: sevColor(m.p) }}
              onClick={() => go(m.i)} aria-label={`${m.kind}：AIと違う局面`} title={m.p == null ? '' : `実際の選択 ${Math.round(m.p * 100)}%`}>{m.kind}</button>
          ))}
        </div>
        {hasGraph && graphOpen && <OutlookGraph series={graph!} />}
        <div className="rv-ticks">{own.map((i) => <span key={i} style={{ left: pos(i) }} />)}</div>
        <input type="range" min={0} max={last} value={curIndex} onChange={(e) => go(Number(e.target.value))} aria-label="局面" />
      </div>
      <div className={`rv-btns ${play ? 'with-play' : ''}`}>
        {btn(<IconPrevRound />, '前局', '前の局', prevR ? () => toRound(prevR) : null, 'r')}
        {btn(<IconPrevMiss />, '違う', '前のAIと違う局面', prevMiss != null ? () => go(prevMiss) : null, 'm')}
        {btn(<IconPrevOwn />, '自分', '前の自分の判断', prevOwn != null ? () => go(prevOwn) : null, 'o')}
        {btn(<IconPrev />, '1手', '前', curIndex > 0 ? () => go(curIndex - 1) : null, 's')}
        {play && btn(running ? <IconPause /> : <IconPlay />, running ? '止める' : '再生', running ? '自動で送るのを止める' : '自動で1手ずつ送る', () => setPlaying(!running), 'play')}
        {btn(<IconNext />, '1手', '次', curIndex < last ? () => go(curIndex + 1) : null, 's')}
        {btn(<IconNextOwn />, '自分', '次の自分の判断', nextOwn != null ? () => go(nextOwn) : null, 'o')}
        {btn(<IconNextMiss />, '違う', '次のAIと違う局面', nextMiss != null ? () => go(nextMiss) : null, 'm')}
        {nextR || !onSummary || here < 0 ? btn(<IconNextRound />, '次局', '次の局', nextR ? () => toRound(nextR) : null, 'r') : btn(<IconNextRound />, '結果', '対局のまとめ', onSummary, 'r gs')}
      </div>
      {children}
    </div>
  );
}

/** 終局の見込みの積み上げグラフ（下から 和了・放銃・横移動・流局）。横は局面の並び（スライダーと同じ） */
function OutlookGraph({ series }: { series: (number[] | null)[] }) {
  const W = 300, H = 30;
  const n = series.length;
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * W : 0);
  const vals = series.map((v) => v ?? [0, 0, 0, 0]);
  // c 番目までを足した高さ（cum[c][i]）。下の線は cum[c - 1]
  const cum = END_KINDS.map((_, c) => vals.map((v) => v.slice(0, c + 1).reduce((a, b) => a + (b ?? 0), 0)));
  const pt = (i: number, t: number) => `${x(i).toFixed(1)},${(H - t * H).toFixed(1)}`;
  const paths = END_KINDS.map((k, c) => {
    const top = cum[c];
    const bottom = c > 0 ? cum[c - 1] : vals.map(() => 0);
    const d = `M${top.map((t, i) => pt(i, t)).join('L')}L${bottom.map((b, i) => pt(i, b)).reverse().join('L')}Z`;
    return <path key={c} d={d} fill={k.color} opacity={0.75} />;
  });
  return <svg className="rv-graph" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-label="終局の見込みの移り変わり（和了・放銃・横移動・流局）">{paths}</svg>;
}

/** 局の短い名前（東1、東4-3 など） */
function shortRound(r: R) {
  return `${'東南西北'[Math.floor(r.kyoku / 4)] ?? ''}${(r.kyoku % 4) + 1}${r.honba ? `-${r.honba}` : ''}`;
}
