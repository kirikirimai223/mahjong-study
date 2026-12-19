// 画面の下のメニュー（タブ）。どのタブを光らせるか・メニューを出すかは、ここの純粋な関数で決める
export type TabKey = 'home' | 'sessions' | 'homework' | 'quiz' | 'players';
export const TABS: { key: TabKey; to: string; label: string }[] = [
  { key: 'home', to: '/', label: 'ホーム' },
  { key: 'sessions', to: '/sessions', label: '勉強会' },
  { key: 'homework', to: '/homework', label: '宿題' },
  { key: 'quiz', to: '/quiz', label: '何切る' },
  { key: 'players', to: '/players', label: '成績' },
];

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

/** 今の画面に合うタブ。メンバー・設定・さがすのように、どのタブにも入らない画面は null */
export function activeTab(path: string): TabKey | null {
  if (path === '/' || path === '') return 'home';
  if (under(path, '/sessions')) return 'sessions';
  if (under(path, '/homework')) return 'homework';
  if (under(path, '/quiz')) return 'quiz';
  if (under(path, '/players')) return 'players';
  return null;
}

/** 下のメニューを出すか。局の入力・振り返り（下に自前の操作がある）と当日モードでは出さない */
export function showTabBar(path: string): boolean {
  return !under(path, '/rounds') && !under(path, '/live');
}
