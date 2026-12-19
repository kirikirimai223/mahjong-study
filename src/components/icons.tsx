// 線のアイコン（太さ 2 にそろえる）。◆ « » ▲▼ などの文字をアイコン代わりにしない
import type { ReactNode } from 'react';

function Svg({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="icon">
      {children}
    </svg>
  );
}

export const IconBack = () => <Svg size={14}><path d="M15 18 9 12l6-6" /></Svg>;
export const IconPrev = () => <Svg><path d="M15 18 9 12l6-6" /></Svg>;
export const IconNext = () => <Svg><path d="m9 18 6-6-6-6" /></Svg>;
export const IconPrevRound = () => <Svg><path d="m11 17-5-5 5-5" /><path d="m18 17-5-5 5-5" /></Svg>;
export const IconNextRound = () => <Svg><path d="m13 17 5-5-5-5" /><path d="m6 17 5-5-5-5" /></Svg>;
export const IconPrevOwn = () => <Svg><path d="M6 6v12" /><path d="m17 18-6-6 6-6" /></Svg>;
export const IconNextOwn = () => <Svg><path d="M18 6v12" /><path d="m7 18 6-6-6-6" /></Svg>;
/** AIと違う局面（目印の点＋向き） */
export const IconPrevMiss = () => <Svg><path d="m11 18-6-6 6-6" /><circle cx="17" cy="12" r="3" /></Svg>;
export const IconNextMiss = () => <Svg><path d="m13 18 6-6-6-6" /><circle cx="7" cy="12" r="3" /></Svg>;
export const IconUp = () => <Svg size={14}><path d="m6 15 6-6 6 6" /></Svg>;
export const IconDown = () => <Svg size={14}><path d="m6 9 6 6 6-6" /></Svg>;
/** つかんで動かせる印（横3本線） */
export const IconGrip = () => <Svg size={14}><path d="M5 8h14M5 12h14M5 16h14" /></Svg>;
/** 自動で送る（再生・止める） */
export const IconPlay = () => <Svg><path d="M8 5v14l11-7z" /></Svg>;
export const IconPause = () => <Svg><path d="M9 5v14M15 5v14" /></Svg>;
