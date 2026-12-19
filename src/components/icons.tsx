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

// 下のメニューと上のバーのアイコン（下のメニューは 22px）
export const IconHome = ({ size = 22 }: { size?: number }) => <Svg size={size}><path d="M3 10.5 12 3l9 7.5" /><path d="M5 9.5V20h5v-6h4v6h5V9.5" /></Svg>;
export const IconSessions = ({ size = 22 }: { size?: number }) => <Svg size={size}><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M8 3v4M16 3v4M3 10h18" /></Svg>;
export const IconHomework = ({ size = 22 }: { size?: number }) => <Svg size={size}><path d="m4 7 2 2 3-3" /><path d="m4 15 2 2 3-3" /><path d="M13 8h7M13 16h7" /></Svg>;
export const IconQuiz = ({ size = 22 }: { size?: number }) => <Svg size={size}><rect x="6" y="3" width="12" height="18" rx="2.5" /><circle cx="12" cy="9" r="1.5" /><circle cx="12" cy="15" r="1.5" /></Svg>;
export const IconStats = ({ size = 22 }: { size?: number }) => <Svg size={size}><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></Svg>;
export const IconMembers = ({ size = 18 }: { size?: number }) => <Svg size={size}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.8c1.7.8 2.9 2.6 3.5 5.2" /></Svg>;
export const IconSettings = ({ size = 18 }: { size?: number }) => <Svg size={size}><circle cx="12" cy="12" r="3" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></Svg>;
export const IconSearch = ({ size = 18 }: { size?: number }) => <Svg size={size}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Svg>;
export const IconChevron = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="m9 18 6-6-6-6" /></Svg>;
