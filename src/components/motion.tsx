// 動きの共通部品（Motion を土台に）。OS の「視差効果を減らす」を尊重する
import { animate, motion, MotionConfig, useInView, useMotionValue, useTransform } from 'motion/react';
import { useEffect, useRef, type ReactNode } from 'react';

export const EASE = [0.2, 0.8, 0.2, 1] as const;

export function MotionRoot({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user" transition={{ ease: EASE, duration: 0.5 }}>{children}</MotionConfig>;
}

/** 下からふわっと出る（順に出すときは delay） */
export function Rise({ children, delay = 0, className, as = 'section' }: { children: ReactNode; delay?: number; className?: string; as?: 'section' | 'div' | 'li' }) {
  const C = motion[as];
  return (
    <C className={className} initial={{ opacity: 0, y: 12, filter: 'blur(4px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: 0.6, delay, ease: EASE }}>
      {children}
    </C>
  );
}

/** 数字のカウントアップ */
export function CountUp({ value, digits = 0, duration = 1.2 }: { value: number; digits?: number; duration?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => v.toFixed(digits));
  useEffect(() => {
    if (!inView) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { mv.set(value); return; }
    const c = animate(mv, value, { duration, ease: [0.16, 1, 0.3, 1] });
    return () => c.stop();
  }, [inView, value, digits, duration, mv]);
  return <motion.span ref={ref} className="num">{text}</motion.span>;
}
