// ホームの勉強会カルーセル（Inspora の「Carousel turns into top navigation」を参考に）。
// 最近の勉強会を大きなカードで左右に選べる。下へスクロールすると、カードは画面上の丸ボタンの列に縮む
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { StudySession } from '../lib/supabase';
import { fmtDate } from '../pages/Sessions';

const TINTS = ['var(--accent)', 'var(--sub)', 'var(--neg)', 'var(--pos)'];
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function SessionCarousel({ sessions, counts }: { sessions: StudySession[]; counts: Record<string, { games: number; rounds: number }> }) {
  const list = sessions.slice(0, 8);
  const nav = useNavigate();
  const track = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState(0);
  const [k, setK] = useState(0); // 0 = カルーセル、1 = 丸ボタンに縮んだ

  // 横：真ん中からの距離で、カードを傾けて小さくする
  const layout = useCallback(() => {
    const t = track.current;
    if (!t) return;
    const mid = t.scrollLeft + t.clientWidth / 2;
    let best = 0, bestD = Infinity;
    Array.from(t.children).forEach((c, i) => {
      const el = c as HTMLElement;
      const d = clamp((el.offsetLeft + el.offsetWidth / 2 - mid) / el.offsetWidth, -1.5, 1.5);
      el.style.setProperty('--ry', `${(-d * 22).toFixed(2)}deg`);
      el.style.setProperty('--sc', (1 - Math.min(1, Math.abs(d)) * 0.14).toFixed(3));
      el.style.setProperty('--o', (1 - Math.min(1, Math.abs(d)) * 0.45).toFixed(3));
      if (Math.abs(d) < bestD) { bestD = Math.abs(d); best = i; }
    });
    setFocus(best);
  }, []);
  useEffect(() => { layout(); }, [layout, list.length]);

  // 縦：カルーセルが上に隠れていくほど、丸ボタンの列を出す
  useEffect(() => {
    const on = () => {
      const h = hero.current;
      if (!h) return;
      const r = h.getBoundingClientRect();
      setK(clamp((48 - r.top) / Math.max(1, r.height - 40), 0, 1));
    };
    on();
    window.addEventListener('scroll', on, { passive: true });
    window.addEventListener('resize', on);
    return () => { window.removeEventListener('scroll', on); window.removeEventListener('resize', on); };
  }, []);

  if (!list.length) return null;
  const open = (i: number) => {
    if (i === focus) return nav(`/sessions/${list[i].id}`);
    const el = track.current?.children[i] as HTMLElement | undefined;
    el?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  };
  const dotsOn = k > 0.6;
  return (
    <>
      <div ref={hero} className="carousel-hero" style={{ opacity: clamp(1 - k * 1.4, 0, 1), transform: `translateY(${k * 30}px) scale(${1 - k * 0.3})` }}>
        <div ref={track} className="carousel-track" onScroll={layout}>
          {list.map((s, i) => {
            const c = counts[s.id];
            return (
              <button key={s.id} type="button" className={`carousel-card${i === focus ? ' on' : ''}`} style={{ ['--tint' as string]: TINTS[i % TINTS.length] }} onClick={() => open(i)}
                aria-label={`${fmtDate(s.held_on)} ${s.title || 'テーマなし'}${i === focus ? 'を開く' : ''}`}>
                <span className="num cc-date">{fmtDate(s.held_on)}</span>
                <b className="cc-title">{s.title || '（テーマなし）'}</b>
                <span className="cc-sub">{c ? `${c.games}半荘・${c.rounds}局` : '半荘なし'}{s.participants.length > 0 && `・${s.participants.join('・')}`}</span>
              </button>
            );
          })}
        </div>
      </div>
      <div className={`carousel-dots${dotsOn ? ' on' : ''}`} style={{ opacity: clamp((k - 0.45) / 0.55, 0, 1) }} aria-hidden={!dotsOn}>
        <div className="cd-inner">
          {list.map((s, i) => (
            <button key={s.id} type="button" tabIndex={dotsOn ? 0 : -1} className={i === focus ? 'on' : ''} style={{ ['--tint' as string]: TINTS[i % TINTS.length] }}
              onClick={() => nav(`/sessions/${s.id}`)} aria-label={`${fmtDate(s.held_on)} ${s.title || 'テーマなし'}を開く`}>
              <span className="num">{s.held_on.slice(5).replace('-', '/').replace(/^0/, '')}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
