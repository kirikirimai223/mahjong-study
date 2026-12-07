import { useState, type FormEvent } from 'react';
import { errorText, supabase } from '../lib/supabase';
import { motion } from 'motion/react';
import { APP_NAME } from '../brand';
import { Logo } from '../components/Logo';
import { Tile, useTileCss } from '../lib/tiles';

export function Login() {
  // 招待の案内文のリンク（?signup=1&email=…）から来たら、登録の画面でアドレスを入れておく
  const params = new URLSearchParams(window.location.search);
  const [mode, setMode] = useState<'signin' | 'signup'>(params.get('signup') ? 'signup' : 'signin');
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: 'bad' | 'good'; text: string } | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setMsg(null);
    const creds = { email: email.trim().toLowerCase(), password };
    const { data, error } = mode === 'signin'
      ? await supabase.auth.signInWithPassword(creds)
      : await supabase.auth.signUp(creds);
    setBusy(false);
    if (error) return setMsg({ kind: 'bad', text: errorText(error) });
    if (mode === 'signup' && !data.session) setMsg({ kind: 'good', text: '確認メールを送りました。メールのリンクを開いてからログインしてください' });
  }

  return (
    <main className="login">
      <LoginHero />
      <motion.form className="login-form" onSubmit={submit} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.25 }}>
        <div className="login-tabs" role="tablist">
          <motion.span className="login-tab-bg" aria-hidden="true" animate={{ x: mode === 'signin' ? '0%' : '100%' }} transition={{ type: 'spring', stiffness: 420, damping: 36 }} />
          <button type="button" role="tab" aria-selected={mode === 'signin'} className={mode === 'signin' ? 'on' : ''} onClick={() => { setMode('signin'); setMsg(null); }}>ログイン</button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} className={mode === 'signup' ? 'on' : ''} onClick={() => { setMode('signup'); setMsg(null); }}>はじめて登録</button>
        </div>
        <label>メールアドレス<input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>パスワード<input type="password" required minLength={6} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {msg && <p className={`login-msg ${msg.kind}`}>{msg.text}</p>}
        <button className="primary login-cta" disabled={busy}><span className="sweep" aria-hidden="true" /><span>{busy ? '送信中…' : mode === 'signin' ? 'ログイン' : '登録する'}</span></button>
        <p className="center small quiet">招待されたメールアドレスでだけ使えます</p>
      </motion.form>
    </main>
  );
}

/** 浮かぶ牌・見出し（ログインと招待待ちの画面で共通） */
const FLOAT: [number, string, string, number, number][] = [[15, '8%', '18%', 1, 0], [42, '64%', '8%', 1.15, 0.6], [25, '34%', '40%', 0.9, 1.2], [37, '76%', '46%', 1, 0.3], [51, '14%', '62%', 0.85, 0.9]];
function LoginHero() {
  useTileCss();
  return (
    <div className="login-hero">
      <div className="login-grid" aria-hidden="true" />
      <div className="login-tiles" aria-hidden="true">
        {FLOAT.map(([t, x, y, sc, d], i) => (
          <motion.span key={i} style={{ left: x, top: y, ['--ltw' as string]: `${Math.round(40 * sc)}px` }} initial={{ opacity: 0, y: 20, rotate: i % 2 ? 8 : -8 }}
            animate={{ opacity: 1, y: [0, -10, 0], rotate: i % 2 ? [6, 2, 6] : [-6, -2, -6] }} transition={{ opacity: { duration: 0.6, delay: d * 0.3 }, y: { duration: 5 + i, repeat: Infinity, ease: 'easeInOut', delay: d }, rotate: { duration: 6 + i, repeat: Infinity, ease: 'easeInOut' } }}>
            <Tile t={t} />
          </motion.span>
        ))}
      </div>
      <motion.div className="login-copy" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, delay: 0.1 }}>
        <span className="login-badge"><Logo size={20} />招待制の勉強会</span>
        <h1>打った一打を、<br /><em>みんなで</em>強くする。</h1>
        <p>牌譜とAI解析を持ち寄って、局ごとに話せる{APP_NAME}のノートです。</p>
      </motion.div>
    </div>
  );
}

export function NotInvited({ email }: { email: string }) {
  return (
    <main className="login">
      <LoginHero />
      <div className="login-form">
        <p className="login-msg warn">{email} はまだ招待されていません。管理者に招待を頼んでから、もう一度開いてください。</p>
        <button onClick={() => supabase.auth.signOut()}>ログアウト</button>
      </div>
    </main>
  );
}
