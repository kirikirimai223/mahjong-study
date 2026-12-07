import { APP_NAME } from '../brand';
import { useAuth } from '../lib/auth';
import { supabase } from '../lib/supabase';
import { THEMES, useTheme } from '../theme/theme';

/** 設定：色のテーマ（この端末に保存）とログアウト */
export function Settings() {
  const [theme, setTheme] = useTheme();
  const { state } = useAuth();
  const email = state.status === 'member' ? state.session.user.email : '';
  return (
    <main className="settings">
      <h2>設定</h2>
      <section className="card stack">
        <h3>色</h3>
        <div className="theme-picker" role="radiogroup" aria-label="色のテーマ">
          {THEMES.map((t) => (
            <button key={t.id} role="radio" aria-checked={theme === t.id} className={`theme-opt ${theme === t.id ? 'on' : ''}`}
              onClick={() => setTheme(t.id)} style={{ ['--sw-bg' as string]: t.bg, ['--sw-ac' as string]: t.accent }}>
              <span className="sw" aria-hidden="true"><i /></span>
              <span>{t.name}</span>
              {t.id === THEMES[0].id && <small>標準</small>}
            </button>
          ))}
        </div>
        <p className="small quiet">色はこの端末だけに保存されます。</p>
      </section>
      <section className="card stack">
        <h3>アカウント</h3>
        {email && <p className="small quiet">{email} でログインしています。</p>}
        <button onClick={() => supabase.auth.signOut()}>ログアウト</button>
      </section>
      <p className="small quiet center">{APP_NAME}</p>
    </main>
  );
}
