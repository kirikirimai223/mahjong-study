// ホームの「今日の局」：少しずつ前の勉強会から選んだ AI と分かれた局を、カードの輪にして回す（Inspora の Interactive Photo Memories を参考に）
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { tileName, type Tile as T } from '../core/types';
import { roundLabelOf } from '../lib/data';
import { mjaiTile } from '../lib/naga';
import type { TodayCard } from '../lib/todayRounds';
import { Tile, useTileCss } from '../lib/tiles';

const TINTS = ['var(--accent)', 'var(--sub)', 'var(--neg)', 'var(--pos)'];
const CARD_W = 236;
const nameOf = (m: string) => { const t = mjaiTile(m); return t == null ? m : tileName(t as T); };
const md = (iso: string) => `${+iso.slice(5, 7)}/${+iso.slice(8, 10)}`;

export function TodayRounds({ cards, titleOf }: { cards: TodayCard[]; titleOf: (held: string) => string }) {
  useTileCss();
  const nav = useNavigate();
  const n = cards.length;
  const step = 360 / Math.max(1, n);
  const radius = n < 3 ? 160 : Math.round(CARD_W / 2 / Math.tan(Math.PI / n) + 18);
  const [rot, setRot] = useState(0);
  const [drag, setDrag] = useState(false);
  const g = useRef({ x: 0, r: 0, moved: false });
  if (!n) return null;
  const front = ((Math.round(-rot / step) % n) + n) % n;
  const snap = (r: number) => Math.round(r / step) * step;
  const go = (d: number) => setRot((r) => snap(r) - d * step);
  const open = (i: number) => {
    if (g.current.moved) return;
    if (i !== front) { setRot((r) => snap(r) - ((((i - front) % n) + n + Math.floor(n / 2)) % n - Math.floor(n / 2)) * step); return; }
    nav(`/quiz?q=${encodeURIComponent(cards[i].q.key)}`);
  };
  return (
    <section className="today" aria-roledescription="カルーセル" aria-label="今日の局">
      <div className="row between today-head">
        <b>今日の局</b>
        <small className="quiet">AIと分かれた局を、少し前の勉強会から</small>
      </div>
      <div className={`today-stage${drag ? ' drag' : ''}`}
        onPointerDown={(e) => { if (n < 2) return; g.current = { x: e.clientX, r: rot, moved: false }; setDrag(true); }}
        onPointerMove={(e) => { if (!drag) return; const dx = e.clientX - g.current.x; if (Math.abs(dx) > 6) { g.current.moved = true; (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId); } setRot(g.current.r + dx * 0.35); }}
        onPointerUp={() => { if (!drag) return; setDrag(false); setRot((r) => snap(r)); setTimeout(() => { g.current.moved = false; }, 0); }}
        onPointerCancel={() => { setDrag(false); setRot((r) => snap(r)); g.current.moved = false; }}>
        <div className="today-ring" style={{ transform: `translateZ(${-radius}px) rotateY(${rot}deg)` }}>
          {cards.map((c, i) => {
            const rel = ((i * step + rot) % 360 + 540) % 360 - 180;
            const tiles = [...c.q.hand, ...(c.q.drawn != null ? [c.q.drawn] : [])];
            return (
              <button key={c.q.key} type="button" className={`today-card${i === front ? ' on' : ''}`} tabIndex={i === front ? 0 : -1}
                style={{ transform: `rotateY(${i * step}deg) translateZ(${radius}px)`, opacity: Math.max(0.12, Math.cos((rel * Math.PI) / 180)), ['--tint' as string]: TINTS[i % TINTS.length] }}
                aria-hidden={i !== front} aria-label={i === front ? `${c.label}の局を解き直す` : undefined} onClick={() => open(i)}>
                <span className="num tc-when">{c.label}・{md(c.held)}</span>
                <b className="tc-title">{titleOf(c.held) || '（テーマなし）'}</b>
                <small className="quiet">{roundLabelOf(c.q.kyoku, c.q.honba)}・{c.q.turn}打目・{c.q.name}</small>
                <span className="tc-hand">{tiles.map((t, k) => <Tile key={k} t={t} cls={k === tiles.length - 1 && c.q.drawn != null ? 'tc-drawn' : ''} />)}</span>
                <span className="tc-vs"><span className="neg">{c.q.name || 'あなた'} {nameOf(c.q.real)}</span><span className="accent">{c.q.type} {nameOf(c.q.best)}</span></span>
              </button>
            );
          })}
        </div>
      </div>
      {n > 1 && (
        <div className="today-nav">
          <button type="button" onClick={() => go(-1)} aria-label="前の局">‹</button>
          <span className="today-dots" aria-hidden="true">{cards.map((c, i) => <i key={c.q.key} className={i === front ? 'on' : ''} />)}</span>
          <button type="button" onClick={() => go(1)} aria-label="次の局">›</button>
        </div>
      )}
    </section>
  );
}
