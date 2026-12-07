import { APP_NAME } from '../brand';

/** ロゴ（仮）。差し替えるときはこのファイルだけ直せばよい */
export function Logo({ size = 30, withName = false }: { size?: number; withName?: boolean }) {
  return (
    <span className="logo" aria-label={withName ? undefined : APP_NAME}>
      <span className="logo-mark" aria-hidden="true" style={{ width: size, height: size, fontSize: size * 0.46 }}>牌</span>
      {withName && <span className="logo-name">{APP_NAME}</span>}
    </span>
  );
}
