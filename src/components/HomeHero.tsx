// ホームのいちばん上：ロゴと吹き出し（あいさつ＋「今日はどうしますか？」の大きなボタン）
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from './Logo';
import { IconChevron } from './icons';
import { useAuth } from '../lib/auth';
import { homeGuide } from '../lib/homeGuide';
import { greeting } from '../lib/homeStats';
import { loadHomework, targetSession } from '../lib/homework';

export function HomeHero({ sessions, analyzed }: { sessions: { id: string; title: string }[] | null; analyzed: boolean }) {
  const { state } = useAuth();
  const me = state.status === 'member' ? state.member : null;
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!me) return;
    loadHomework(me.id).then((d) => {
      const t = targetSession(d.sessions);
      setLeft(d.items.filter((h) => (h.session_id ?? '') === (t?.id ?? '') && !d.done.has(h.id)).length);
    }, () => setLeft(null));
  }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const g = homeGuide({ sessions, homeworkLeft: left, analyzed, hello: me ? `${greeting()}、${me.display_name}さん` : greeting() });
  return (
    <section className="hero" aria-label="今日はどうしますか">
      <span className="hero-mark"><Logo size={64} /></span>
      <div className="card hero-bubble">
        <p className="hero-title">{g.title}</p>
        <p className="hero-text quiet">{g.text}</p>
        <div className="hero-actions">
          {g.actions.map((a) => (
            <Link key={a.key} to={a.to} className="hero-action">
              <span className="grow"><b>{a.label}</b>{a.sub && <small className="quiet">{a.sub}</small>}</span>
              <IconChevron />
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
