import { APP_NAME } from '../brand';

/**
 * jandemy のロゴ。学び舎（屋根と3本の柱、まん中の柱がアンバー）のマークと、
 * 「jan」＋シアンの「demy」の名前。色はテーマの --accent / --sub に従う。
 * アプリのアイコン画像（public/*.png）は「名前の下に学び舎」を並べた形。
 */
export function Logo({ size = 30, withName = false }: { size?: number; withName?: boolean }) {
  return (
    <span className="logo" aria-label={withName ? undefined : APP_NAME}>
      <span className="logo-mark" aria-hidden="true" style={{ width: size, height: size }}>
        <svg viewBox="0 0 200 200" width={size * 0.78} height={size * 0.78}>
          <polygon points="24,62 100,24 176,62" fill="var(--accent)" />
          <rect x="40" y="70" width="18" height="76" rx="4" fill="var(--accent)" opacity=".75" />
          <rect x="91" y="70" width="18" height="76" rx="4" fill="var(--sub)" />
          <rect x="142" y="70" width="18" height="76" rx="4" fill="var(--accent)" opacity=".75" />
          <rect x="24" y="151" width="152" height="11" rx="3" fill="var(--accent)" />
        </svg>
      </span>
      {withName && <span className="logo-name">jan<span className="logo-name-accent">demy</span></span>}
    </span>
  );
}
