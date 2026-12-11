// 牌譜の取り込み：読んだ牌譜がフィルムの帯になり、局が1コマずつ並ぶ（Inspora の Cinematic Film Import を参考に）
import { motion } from 'motion/react';
import { EASE } from './motion';

export type FilmFrame = { label: string; summary: string; tone: 'win' | 'draw' };
export type FilmState = { phase: 'read' | 'write' | 'done' | 'error'; frames: FilmFrame[]; msg: string };

export function FilmStrip({ film }: { film: FilmState }) {
  const busy = film.phase === 'read' || film.phase === 'write';
  const p = film.phase === 'read' ? 0.12 : film.phase === 'write' ? 0.6 : 1;
  return (
    <div className={`film ${film.phase}`} role="status" aria-live="polite">
      {film.frames.length > 0 && (
        <motion.div className="film-strip" initial={{ opacity: 0, scaleY: 0.3 }} animate={{ opacity: 1, scaleY: 1 }} transition={{ duration: 0.4, ease: EASE }}>
          <i className="film-holes" aria-hidden="true" />
          <div className="film-frames">
            {film.frames.map((f, k) => (
              <motion.div key={k} className={`film-frame ${f.tone}`} initial={{ opacity: 0, x: 40, scale: 0.85 }} animate={{ opacity: 1, x: 0, scale: 1 }}
                transition={{ duration: 0.4, delay: 0.15 + k * 0.09, ease: EASE }}>
                <span className="num">{String(k + 1).padStart(2, '0')}</span>
                <b>{f.label}</b>
                <small>{f.summary}</small>
              </motion.div>
            ))}
          </div>
          <i className="film-holes" aria-hidden="true" />
        </motion.div>
      )}
      <div className="film-pill">
        {busy && <span className="spin" aria-hidden="true" />}
        {film.phase === 'done' && <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>}
        <span>{film.msg}</span>
        {film.phase !== 'error' && <span className="film-bar" aria-hidden="true"><motion.i animate={{ width: `${p * 100}%` }} transition={{ duration: 0.5, ease: EASE }} /></span>}
      </div>
    </div>
  );
}
