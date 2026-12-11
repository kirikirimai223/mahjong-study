// 消したカードが、右から砂のように崩れて消える（Inspora の Dust Particle Deletion を参考に）
import { useMemo } from 'react';

export const DUST_MS = 950;
const COLORS = ['var(--surface2)', 'var(--line)', 'var(--accent)', 'var(--ink2)', 'var(--surface)'];

/** 粒の位置と飛び方。散らばり方は大きさから決める（描くたびに変わらないように） */
function makeDots(w: number, h: number) {
  let seed = (Math.round(w) * 73856093) ^ (Math.round(h) * 19349663);
  const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = Math.min(260, Math.max(60, Math.round((w * h) / 180)));
  return Array.from({ length: n }, (_, k) => {
    const x = rnd() * w, y = rnd() * h;
    return { k, x, y, s: 2 + rnd() * 3, c: COLORS[k % COLORS.length], dx: 30 + rnd() * 70, dy: -20 - rnd() * 50, t: 0.45 + rnd() * 0.45, d: ((w - x) / Math.max(1, w)) * 0.5 };
  });
}

/** 崩れている間だけ、カードの上に重ねる粒（親は position:relative） */
export function Dust({ w, h }: { w: number; h: number }) {
  const dots = useMemo(() => makeDots(w, h), [w, h]);
  return (
    <div className="dust" aria-hidden="true">
      {dots.map((p) => (
        <i key={p.k} style={{ left: p.x, top: p.y, width: p.s, height: p.s, background: p.c, ['--dx' as string]: `${p.dx}px`, ['--dy' as string]: `${p.dy}px`, animationDuration: `${p.t}s`, animationDelay: `${p.d}s` }} />
      ))}
    </div>
  );
}
