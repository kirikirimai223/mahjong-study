import { useEffect } from 'react';
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { AuthProvider, useAuth } from './lib/auth';
import { Login, NotInvited } from './pages/Login';
import { Sessions } from './pages/Sessions';
import { SessionDetail } from './pages/SessionDetail';
import { Members } from './pages/Members';
import { RoundPage } from './pages/RoundPage';
import { ReviewPage } from './pages/ReviewPage';
import { PlayerPage, Players } from './pages/Players';
import { Settings } from './pages/Settings';
import { Search } from './pages/Search';
import { Homework } from './pages/Homework';
import { Quiz } from './pages/Quiz';
import { Live } from './pages/Live';
import { Logo } from './components/Logo';
import { MotionRoot } from './components/motion';
import { ToastHost } from './components/ui';

/** ⌘K（Ctrl+K）でどこからでも「まとめて探す」を開く */
function useSearchShortcut(on: boolean) {
  const nav = useNavigate();
  useEffect(() => {
    if (!on) return;
    const f = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); nav('/search'); } };
    window.addEventListener('keydown', f);
    return () => window.removeEventListener('keydown', f);
  }, [on, nav]);
}

function Shell() {
  const { state, refresh } = useAuth();
  useSearchShortcut(state.status === 'member');
  const loc = useLocation();
  if (state.status === 'loading') return <main className="narrow"><p className="quiet">読み込み中…</p></main>;
  if (state.status === 'signedOut') return <Login />;
  if (state.status === 'notInvited') return <NotInvited email={state.email} />;
  if (state.status === 'error') return <main className="narrow"><p className="bad">{state.message}</p><button onClick={refresh}>もう一度</button></main>;
  // 当日モード（テレビ）はアプリのヘッダーを出さない
  if (loc.pathname.startsWith('/live/')) return <Routes><Route path="/live/:id" element={<Live />} /></Routes>;
  return (
    <>
      <header className="top">
        <Link to="/" className="brand"><Logo size={26} withName /></Link>
        <nav>
          <NavLink to="/" end>勉強会</NavLink>
          <NavLink to="/homework">宿題</NavLink>
          <NavLink to="/quiz">何切る</NavLink>
          <NavLink to="/players">プレイヤー</NavLink>
          <NavLink to="/members">メンバー</NavLink>
          <NavLink to="/settings" aria-label="設定">設定</NavLink>
        </nav>
      </header>
      <Routes>
        <Route path="/" element={<Sessions />} />
        <Route path="/sessions/:id" element={<SessionDetail />} />
        <Route path="/members" element={<Members />} />
        <Route path="/players" element={<Players />} />
        <Route path="/players/:name" element={<PlayerPage />} />
        <Route path="/rounds/:id" element={<RoundPage />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/search" element={<Search />} />
        <Route path="/homework" element={<Homework />} />
        <Route path="/quiz" element={<Quiz />} />
        <Route path="/rounds/:id/review" element={<ReviewPage />} />
        <Route path="*" element={<main><p>ページが見つかりません。<Link to="/">一覧へ</Link></p></main>} />
      </Routes>
    </>
  );
}

export default function App() {
  return (
    <MotionRoot>
      <ToastHost>
        <AuthProvider>
          <BrowserRouter>
            <Shell />
          </BrowserRouter>
        </AuthProvider>
      </ToastHost>
    </MotionRoot>
  );
}
