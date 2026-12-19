// まとめて探す（Raycast風）：勉強会・局・プレイヤー・コメント・操作を1つの入力欄から
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { APP_NAME } from '../brand';
import { Logo } from '../components/Logo';
import { aiSummary } from '../lib/homeStats';
import { loadPlayerData } from '../lib/playerData';
import { buildReports, personResolver } from '../lib/playerStats';
import { KIND_LABEL, searchItems, type Kind, type SearchItem } from '../lib/search';
import { supabase, type StudySession } from '../lib/supabase';
import { fmtDate } from './Sessions';

const ACTIONS: SearchItem[] = [
  { kind: 'action', key: 'a-new', mark: '新', title: '新しい勉強会をつくる', sub: '', href: '/sessions?new=1', hay: '新しい勉強会をつくる 作成 追加' },
  { kind: 'action', key: 'a-homework', mark: '宿', title: '宿題リストを開く', sub: '', href: '/homework', hay: '宿題 やること homework todo' },
  { kind: 'action', key: 'a-quiz', mark: '切', title: '何切る問題集を解く', sub: '', href: '/quiz', hay: '何切る 問題 クイズ quiz 悪手' },
  { kind: 'action', key: 'a-duplicate', mark: '局', title: 'デュプリケートで練習する', sub: '', href: '/quiz/duplicate', hay: 'デュプリケート 練習 局 難しさ duplicate' },
  { kind: 'action', key: 'a-players', mark: '人', title: 'プレイヤーのスタッツを見る', sub: '', href: '/players', hay: 'プレイヤー スタッツ 成績 名寄せ' },
  { kind: 'action', key: 'a-members', mark: '招', title: 'メンバーを招待する', sub: '', href: '/members', hay: 'メンバー 招待 invite' },
  { kind: 'action', key: 'a-theme', mark: '色', title: '色を変える', sub: '設定', href: '/settings', hay: '色 テーマ 設定 ログアウト settings' },
];

async function loadItems(): Promise<SearchItem[]> {
  const [s, g, r, c] = await Promise.all([
    supabase.from('study_sessions').select('id, held_on, title, participants, note').order('held_on', { ascending: false }),
    supabase.from('study_games').select('id, session_id, name'),
    supabase.from('study_rounds').select('id, game_id, kyoku, honba, label, summary, created_at').order('created_at', { ascending: false }),
    supabase.from('study_comments').select('id, round_id, position_id, speaker, body, tags, created_at').order('created_at', { ascending: false }).limit(300),
  ]);
  const sessions = (s.data ?? []) as Pick<StudySession, 'id' | 'held_on' | 'title' | 'participants' | 'note'>[];
  const games = (g.data ?? []) as { id: string; session_id: string | null; name: string }[];
  const rounds = (r.data ?? []) as { id: string; game_id: string | null; label: string; summary: string }[];
  const comments = (c.data ?? []) as { id: string; round_id: string; speaker: string; body: string; tags: string[] }[];
  const sById = new Map(sessions.map((x) => [x.id, x]));
  const gById = new Map(games.map((x) => [x.id, x]));
  const rById = new Map(rounds.map((x) => [x.id, x]));
  const where = (gameId: string | null) => {
    const gm = gameId ? gById.get(gameId) : undefined;
    const ss = gm?.session_id ? sById.get(gm.session_id) : undefined;
    return [ss ? `${ss.held_on.slice(5).replace('-', '/')} ${ss.title}` : '', gm?.name ?? ''].filter(Boolean).join('・');
  };
  const out: SearchItem[] = [];
  for (const x of sessions) out.push({ kind: 'session', key: x.id, mark: (x.title || '会').slice(0, 1), title: x.title || '（テーマなし）', sub: fmtDate(x.held_on), href: `/sessions/${x.id}`,
    hay: [x.title, x.held_on, fmtDate(x.held_on), x.note, ...x.participants].join(' ') });
  for (const x of rounds) {
    const w = where(x.game_id);
    const bad = /ロン/.test(x.summary);
    out.push({ kind: 'round', key: x.id, mark: '局', title: `${x.label} ${x.summary}`, sub: w, href: `/rounds/${x.id}/review`, hay: `${x.label} ${x.summary} ${w}`, tone: bad ? 'neg' : undefined });
  }
  for (const x of comments) {
    const rd = rById.get(x.round_id);
    out.push({ kind: 'comment', key: x.id, mark: (x.speaker || '言').slice(0, 1), title: x.body.replace(/\s+/g, ' '), sub: rd ? rd.label : '', href: `/rounds/${x.round_id}/review`,
      hay: [x.body, x.speaker, ...x.tags, rd?.label ?? ''].join(' ') });
  }
  return out;
}

export function Search() {
  const nav = useNavigate();
  const [items, setItems] = useState<SearchItem[] | null>(null);
  const [players, setPlayers] = useState<SearchItem[]>([]);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<Kind | 'all'>('all');
  const [hi, setHi] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    loadItems().then(setItems, () => setItems([]));
    loadPlayerData().then((d) => {
      const reps = buildReports(d.inputs, personResolver(d.people, d.aliases), false);
      setPlayers([...reps.values()].sort((a, b) => b.byPlayers[4].stats.rounds + b.byPlayers[3].stats.rounds - a.byPlayers[4].stats.rounds - a.byPlayers[3].stats.rounds).map((rep) => {
        const ai = aiSummary(rep);
        return { kind: 'player', key: rep.key, mark: rep.key.slice(0, 1), title: rep.key, sub: ai ? `一致 ${(ai.match * 100).toFixed(1)}%` : '', href: `/players/${encodeURIComponent(rep.key)}`, hay: [rep.key, ...rep.names].join(' '), tone: 'accent' };
      }));
    }, () => {});
  }, []);
  const groups = useMemo(() => searchItems([...(items ?? []), ...players, ...ACTIONS], q, kind), [items, players, q, kind]);
  const flat = groups.flatMap((g) => g.items);
  const cur = Math.min(hi, Math.max(0, flat.length - 1));
  const open = (it?: SearchItem) => { if (it) nav(it.href); };
  function onKey(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHi((cur + 1) % Math.max(1, flat.length)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((cur - 1 + flat.length) % Math.max(1, flat.length)); }
    else if (e.key === 'Enter') { e.preventDefault(); open(flat[cur]); }
    else if (e.key === 'Escape') { e.preventDefault(); nav(-1); }
  }
  let n = 0;
  return (
    <main className="search-page" onKeyDown={onKey}>
      <motion.section className="palette-box" initial={{ opacity: 0, scale: 0.97, y: -8 }} animate={{ opacity: 1, scale: 1, y: 0 }} transition={{ duration: 0.35 }}>
        <label className="palette-input">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input ref={input} type="search" aria-label="まとめてさがす" value={q} placeholder="勉強会・局・プレイヤー・操作をさがす…" onChange={(e) => { setQ(e.target.value); setHi(0); }} />
          <button className="esc num" onClick={() => nav(-1)}>esc</button>
        </label>
        <div className="palette-chips">
          {(['all', 'session', 'round', 'player', 'comment', 'action'] as const).map((k) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setHi(0); input.current?.focus(); }}>{k === 'all' ? 'すべて' : KIND_LABEL[k]}</button>
          ))}
        </div>
        <div className="palette-list" role="listbox" aria-label="さがした結果">
          {items === null && <p className="quiet small center">読み込み中…</p>}
          {items !== null && groups.length === 0 && <p className="quiet small center">当てはまるものがありません</p>}
          {groups.map((g) => (
            <div key={g.kind}>
              <div className="palette-group">{g.label}</div>
              {g.items.map((it) => {
                const i = n++;
                return (
                  <motion.a key={`${it.kind}-${it.key}`} href={it.href} role="option" aria-selected={i === cur} className={`palette-item ${i === cur ? 'on' : ''}`}
                    onMouseEnter={() => setHi(i)} onClick={(e) => { e.preventDefault(); open(it); }}
                    initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22, delay: Math.min(i, 12) * 0.025 }}>
                    <span className={`pi-mark ${it.tone ?? ''}`}>{it.mark}</span>
                    <span className="pi-title">{it.title}</span>
                    <span className="pi-sub num">{it.sub}</span>
                  </motion.a>
                );
              })}
            </div>
          ))}
        </div>
        <div className="palette-foot">
          <Logo size={18} /><span>{APP_NAME}</span>
          <span className="grow" />
          <span className="kbd-hint">開く</span><kbd className="num kbd-hint">↵</kbd><span className="kbd-hint">選ぶ</span><kbd className="num kbd-hint">↑↓</kbd>
        </div>
      </motion.section>
    </main>
  );
}
