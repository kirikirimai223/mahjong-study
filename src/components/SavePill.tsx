// 局の入力の保存状態（Inspora の「Dynamic Island」を参考に）。
// 変更があると横に伸びて「自動保存まで 2.1秒」、その待ち時間をふちの線が一周して知らせる。
// 保存中は線が回り、保存できたら「保存しました」と出てから小さく戻る
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export type PillState = 'saved' | 'dirty' | 'saving' | 'error' | 'done';

export function SavePill({ state, since, wait }: { state: PillState; since: number; wait: number }) {
  const box = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [now, setNow] = useState(() => performance.now());
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.offsetWidth, h: el.offsetHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // 自動保存までの待ち時間を数える
  useEffect(() => {
    if (state !== 'dirty') return;
    let raf = 0;
    const tick = () => { setNow(performance.now()); raf = requestAnimationFrame(tick); };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [state]);
  const p = state === 'dirty' ? Math.min(1, Math.max(0, (now - since) / wait)) : 0;
  const left = Math.max(0, ((1 - p) * wait) / 1000).toFixed(1);
  const text = { saved: '保存済み', dirty: `自動保存まで ${left}秒`, saving: '保存中…', error: '保存できませんでした', done: '保存しました' }[state];
  const dash = state === 'dirty' ? `${(p * 100).toFixed(2)} 100` : state === 'saving' ? '22 78' : state === 'done' ? '100 0' : '0 100';
  const { w, h } = size;
  return (
    <span ref={box} className={`status pill ${state}`} role="status">
      {w > 0 && (
        <svg className="pill-trace" width={w} height={h} aria-hidden="true">
          <rect x="0.75" y="0.75" width={w - 1.5} height={h - 1.5} rx={(h - 1.5) / 2} pathLength={100} strokeDasharray={dash} strokeDashoffset={25} />
        </svg>
      )}
      {state === 'done'
        ? <svg className="pill-check" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5L20 7" /></svg>
        : <i aria-hidden="true" />}
      <span className="num">{text}</span>
    </span>
  );
}
