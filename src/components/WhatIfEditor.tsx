// もしも局面の卓：河・手・ドラ表示牌の牌を押して別の牌に替え、真ん中を押して点数・場風・本場・供託を変える
import { useState } from 'react';
import { Tile } from '../lib/tiles';
import { mjaiTile } from '../lib/naga';
import type { MjaiEvent } from '../lib/mikiri';
import {
  boardAt, countEdits, editCut, editPoints, editTile, minKyotaku, NO_EDITS, pointsAt, tileChoices,
  type BoardRiver, type Points, type WhatIfEdits,
} from '../lib/whatIf';

const REL = ['自分', '下家', '対面', '上家'];
const ROT = [0, -90, 180, 90]; // 手前・下家・対面・上家（振り返りの卓と同じ）
const WIND = ['東', '南', '西', '北'];
const BAKAZE: Record<string, string> = { E: '東', S: '南', W: '西', N: '北' };

/** 選んでいるもの：牌（low は卓の下の方にあるので、選ぶ欄を上に出す）か、点数など */
type Pick = { key: string; title: string; low: boolean; river?: BoardRiver } | 'points' | null;
type Props = { evs: MjaiEvent[]; seat: number; at: number; names: string[]; edits: WhatIfEdits; onChange: (e: WhatIfEdits) => void; disabled: boolean };
type Cell = { key: string | null; pai: string; title: string; low: boolean; cls?: string; river?: BoardRiver; drawn?: boolean };

const sortKey = (p: string) => { const t = mjaiTile(p) ?? 99; return t > 50 ? (t - 50) * 10 + 5.5 : t; };

export function WhatIfEditor({ evs, seat, at, names, edits, onChange, disabled }: Props) {
  const [pick, setPick] = useState<Pick>(null);
  const board = boardAt(evs, seat, at, edits);
  const original = pointsAt(evs, at);
  const points = edits.points ?? original;
  const start = evs.find((e) => e.type === 'start_kyoku')!;
  const n = countEdits(evs, at, edits);
  const open = disabled ? null : pick;
  const tile = open && open !== 'points' ? open : null;

  const cell = ({ key, pai, title, low, cls = '', river, drawn }: Cell) => {
    const t = mjaiTile(pai);
    if (t == null) return null;
    if (!key) return <Tile key={river?.at} t={t} cls={cls} />;
    const changed = key in edits.tiles || (!!river && river.at in edits.tsumogiri);
    const on = tile?.key === key;
    return (
      <button type="button" key={river?.at ?? key} className={`wi-t ${changed ? 'changed' : ''} ${on ? 'on' : ''} ${drawn ? 'drawn' : ''}`}
        disabled={disabled} aria-pressed={on} aria-label={`${title}を替える`} onClick={() => setPick(on ? null : { key, title, low, river })}>
        <Tile t={t} cls={cls} />
      </button>
    );
  };

  // 手は牌の順に並べ、その局面でツモった牌は右に離して置く
  const drawnKey = evs[at].type === 'tsumo' ? `t:${at}` : '';
  const hand = [
    ...board.hand.filter((h) => h.key !== drawnKey).sort((a, b) => sortKey(a.pai) - sortKey(b.pai)),
    ...board.hand.filter((h) => h.key === drawnKey),
  ];

  return (
    <div className="stack">
      <div className="wi-stage">
        <div className="rtable wi-board">
          <button type="button" className={`r-center wi-center ${edits.points ? 'changed' : ''}`} disabled={disabled} aria-label="点数・場風・本場・供託を変える"
            onClick={() => setPick(pick === 'points' ? null : 'points')}>
            <b>{BAKAZE[points.bakaze]}{'一二三四'[(start.kyoku as number) - 1]}局</b>
            <small>{points.honba}本場・供託{points.kyotaku}</small>
          </button>
          {[0, 1, 2, 3].map((s) => {
            const rel = (s - seat + 4) % 4;
            const river = board.rivers[s];
            const rows = Array.from({ length: Math.ceil(river.length / 6) }, (_, r) => river.slice(r * 6, r * 6 + 6));
            return (
              <div key={s} className={`r-layer ${rel === 0 ? 'acting' : ''}`} style={{ transform: `rotate(${ROT[rel]}deg)` }}>
                <div className="r-label">
                  <span><span className="w">{WIND[(s - (start.oya as number) + 4) % 4]}</span>{names[s]}</span>
                  <span className="sc">{points.scores[s]}</span>
                </div>
                <div className="r-river">
                  {rows.map((row, ri) => (
                    <div key={ri} className="r-row">
                      {row.map((x, j) => cell({
                        key: x.key, pai: x.pai, title: `${REL[rel]}の河 ${ri * 6 + j + 1}枚目`, low: rel === 0, river: x,
                        cls: `${x.riichi ? 'yoko' : ''} ${x.tsumogiri ? 'tg' : ''} ${x.called ? 'called' : ''}`,
                      }))}
                    </div>
                  ))}
                </div>
                <div className="wi-melds">
                  {board.melds[s].map((m, i) => (
                    <span key={i} className="r-meld">
                      {m.tiles.map((p, j) => <Tile key={j} t={mjaiTile(p) ?? 0} cls={m.kind === 'ankan' ? (j === 0 || j === 3 ? 'back' : '') : j === 0 ? 'yoko' : ''} />)}
                    </span>
                  ))}
                </div>
              </div>
            );
          })}
          <div className="wi-dora">ドラ表示<span>{board.doras.map((d, i) => cell({ ...d, title: `ドラ表示牌 ${i + 1}枚目`, low: false }))}</span></div>
        </div>
        <div className="wi-hand">
          {hand.map((h, i) => cell({ ...h, title: `手の牌 ${i + 1}枚目`, low: true, drawn: h.key === drawnKey }))}
        </div>
        {tile && (
          <div className={`wi-pop ${tile.low ? 'at-top' : 'at-bottom'}`} role="dialog" aria-label={tile.title}>
            <div className="row between">
              <b className="small">{tile.title}</b><small className="quiet">数字は見えている枚数</small>
              <button type="button" className="small-btn" onClick={() => setPick(null)}>閉じる</button>
            </div>
            <div className="wi-pick">
              {tileChoices(evs, seat, at, edits, tile.key).map(({ pai, seen, cur, off }) => (
                <button type="button" key={pai} className={cur ? 'on' : ''} disabled={off} aria-pressed={cur}
                  onClick={() => { onChange(editTile(evs, seat, edits, tile.key, pai)); setPick(null); }}>
                  <Tile t={mjaiTile(pai)!} /><small>{pai.endsWith('r') ? '赤' : seen}</small>
                </button>
              ))}
            </div>
            {tile.river && !tile.river.fixedCut && <CutPick evs={evs} edits={edits} at={tile.river.at} onChange={onChange} />}
          </div>
        )}
        {open === 'points' && (
          <div className="wi-pop at-top" role="dialog" aria-label="点数など">
            <div className="row between">
              <b className="small">点数など（この局面の値）</b>
              <button type="button" className="small-btn" onClick={() => setPick(null)}>閉じる</button>
            </div>
            <PointsForm points={points} original={original} min={minKyotaku(evs, at)} seat={seat} names={names} onChange={(p) => onChange(editPoints(evs, at, edits, p))} />
          </div>
        )}
      </div>
      <div className="row between">
        <small className="quiet">{n ? `変更 ${n}か所` : 'まだ変えていません'}</small>
        <span className="row">
          <button type="button" className="small-btn" disabled={disabled} onClick={() => setPick('points')}>点数など</button>
          <button type="button" className="small-btn" disabled={disabled || !n} onClick={() => { onChange(NO_EDITS); setPick(null); }}>元に戻す</button>
        </span>
      </div>
    </div>
  );
}

function CutPick({ evs, edits, at, onChange }: { evs: MjaiEvent[]; edits: WhatIfEdits; at: number; onChange: (e: WhatIfEdits) => void }) {
  const now = edits.tsumogiri[at] ?? !!evs[at].tsumogiri;
  return (
    <div className="wi-cut" role="group" aria-label="手出し・ツモ切り">
      {[false, true].map((tg) => (
        <button type="button" key={String(tg)} className={`small-btn ${now === tg ? 'on' : ''}`} aria-pressed={now === tg} onClick={() => onChange(editCut(evs, edits, at, tg))}>{tg ? 'ツモ切り' : '手出し'}</button>
      ))}
    </div>
  );
}

function PointsForm({ points, original, min, seat, names, onChange }: { points: Points; original: Points; min: number; seat: number; names: string[]; onChange: (p: Points) => void }) {
  const total = (p: Points) => p.scores.reduce((a, b) => a + b, 0) + p.kyotaku * 1000;
  return (
    <>
      <div className="wi-points">
        {[0, 1, 2, 3].map((rel) => {
          const s = (seat + rel) % 4;
          return (
            <div key={s} className="wi-field"><span><b>{REL[rel]}</b> {names[s]}</span>
              <ScoreInput value={points.scores[s]} label={`${REL[rel]}の点数`} onChange={(v) => onChange({ ...points, scores: points.scores.map((x, i) => (i === s ? v : x)) })} />
            </div>
          );
        })}
        <label className="wi-field wide"><span>場風</span>
          <select value={points.bakaze} onChange={(e) => onChange({ ...points, bakaze: e.target.value })}>
            {['E', 'S', 'W', 'N'].filter((w) => w !== 'N' || original.bakaze === 'N').map((w) => <option key={w} value={w}>{BAKAZE[w]}場</option>)}
          </select>
        </label>
        <Counter label="本場" value={points.honba} min={0} onChange={(honba) => onChange({ ...points, honba })} />
        <Counter label="供託" value={points.kyotaku} min={min} onChange={(kyotaku) => onChange({ ...points, kyotaku })} />
      </div>
      {total(points) !== total(original) && <small className="quiet">供託と合わせた合計が{total(points).toLocaleString()}点です（元は{total(original).toLocaleString()}点）。このままでも解析できます</small>}
    </>
  );
}

/** 点数（百点単位で入れる）。数字のキーボードにはマイナスが無いので、1000点ずつのボタンも付ける */
function ScoreInput({ value, label, onChange }: { value: number; label: string; onChange: (v: number) => void }) {
  const [text, setText] = useState<string | null>(null); // 入力の途中の文字（いったん空にしても打ち直せるように）
  const step = (d: number) => { setText(null); onChange(value + d); };
  return (
    <span className="wi-num">
      <button type="button" aria-label={`${label}を1000点減らす`} onClick={() => step(-1000)}>−</button>
      <input inputMode="numeric" maxLength={5} aria-label={`${label}（百点単位）`} value={text ?? String(value / 100)}
        onFocus={(e) => e.target.select()} onBlur={() => setText(null)}
        onChange={(e) => { const t = e.target.value; setText(t); if (/^-?\d+$/.test(t)) onChange(Number(t) * 100); }} />
      <small>00</small>
      <button type="button" aria-label={`${label}を1000点増やす`} onClick={() => step(1000)}>＋</button>
    </span>
  );
}

function Counter({ label, value, min, onChange }: { label: string; value: number; min: number; onChange: (v: number) => void }) {
  return (
    <div className="wi-field"><span>{label}</span>
      <span className="wi-num">
        <button type="button" aria-label={`${label}を減らす`} disabled={value <= min} onClick={() => onChange(value - 1)}>−</button>
        <b>{value}</b>
        <button type="button" aria-label={`${label}を増やす`} disabled={value >= 15} onClick={() => onChange(value + 1)}>＋</button>
      </span>
    </div>
  );
}
