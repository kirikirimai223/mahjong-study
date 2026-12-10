// AI解析の取り込みを、段階ごとのカードで見せる（Inspora の「Deployment deck cards」を参考に）。
// 終わった段階は細い帯に縮んで上に積み重なり、今の段階だけ大きく開いてドットのバーと記録が流れる
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { EASE } from './motion';
import { DECK_STAGES, type DeckState } from '../lib/importDeck';

export function ImportDeck({ deck }: { deck: DeckState }) {
  const running = deck.stage < DECK_STAGES.length && !deck.error;
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setNow(performance.now()), 100);
    return () => window.clearInterval(id);
  }, [running]);
  const done = DECK_STAGES.slice(0, Math.min(deck.stage, DECK_STAGES.length));
  const cur = deck.stage < DECK_STAGES.length ? deck.stage : -1;
  const total = deck.times.reduce((a, b) => a + b, 0);
  const elapsed = Math.max(0, (now - deck.t0) / 1000);
  return (
    <div className="deck" role="status" aria-live="polite">
      <AnimatePresence initial={false}>
        {done.map((label, i) => (
          <motion.div key={label} layout className={`deck-strip s${i}`} style={{ marginInline: (done.length - i) * 8 }}
            initial={{ opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: EASE }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>
            <span className="grow">{label}</span>
            <span className="num">{(deck.times[i] ?? 0).toFixed(1)}s</span>
          </motion.div>
        ))}
        {cur >= 0 && (
          <motion.div key={`cur${cur}`} layout className={`deck-card s${cur}${deck.error ? ' err' : ''}`}
            initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, scaleY: 0.4 }} transition={{ duration: 0.4, ease: EASE }}>
            <div className="deck-head">
              <span className="deck-no num">{cur + 1}</span>
              <b className="grow">{DECK_STAGES[cur]}</b>
              <span className="num quiet">{elapsed.toFixed(1)}s</span>
              {running && <span className="deck-spin" aria-hidden="true" />}
            </div>
            <div className={`deck-dots${deck.progress === null && running ? ' flow' : ''}`} style={{ ['--p' as string]: deck.error ? 1 : deck.progress ?? 0.35 }} aria-hidden="true" />
            <div className="deck-logs">
              {deck.logs.map((l, i) => <div key={`${l.t}${i}`} className={l.err ? 'bad' : ''}><span className="t">{l.t}</span>{l.m}</div>)}
            </div>
          </motion.div>
        )}
        {cur < 0 && (
          <motion.div key="fin" layout className="deck-strip fin" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, ease: EASE }}>
            <span className="grow">取り込みました</span>
            <span className="num">合計 {total.toFixed(1)}s</span>
          </motion.div>
        )}
      </AnimatePresence>
      {cur >= 0 && Array.from({ length: DECK_STAGES.length - cur - 1 }, (_, i) => <div key={i} className="deck-next" style={{ marginInline: (i + 1) * 10 }} />)}
    </div>
  );
}
