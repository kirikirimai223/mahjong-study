// 画面の下のメニュー（ホーム・勉強会・宿題・何切る・成績）
import { Link, useLocation } from 'react-router-dom';
import { IconHome, IconHomework, IconQuiz, IconSessions, IconStats } from './icons';
import { activeTab, TABS, type TabKey } from '../lib/tabs';

const ICONS: Record<TabKey, () => React.ReactNode> = {
  home: () => <IconHome />, sessions: () => <IconSessions />, homework: () => <IconHomework />, quiz: () => <IconQuiz />, players: () => <IconStats />,
};

export function TabBar() {
  const { pathname } = useLocation();
  const on = activeTab(pathname);
  return (
    <nav className="tabbar" aria-label="メニュー">
      {TABS.map((t) => (
        <Link key={t.key} to={t.to} className={on === t.key ? 'on' : ''} aria-current={on === t.key ? 'page' : undefined}>
          {ICONS[t.key]()}
          <span>{t.label}</span>
        </Link>
      ))}
    </nav>
  );
}
