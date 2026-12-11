// ホームの上の部分：あいさつ・検索・AI一致率のリング・記録した局のグラフ・最新の勉強会のカード
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'motion/react';
import { CountUp, EASE, Rise } from '../components/motion';
import { useAuth } from '../lib/auth';
import { aiSummary, greeting, groupReport, linePath, roundBars, scoreLine, type Range } from '../lib/homeStats';
import { loadPlayerData, type PlayerData } from '../lib/playerData';
import { buildReports, personResolver } from '../lib/playerStats';
import { buildQuestions } from '../lib/quiz';
import { supabase, type StudySession } from '../lib/supabase';
import { pickToday } from '../lib/todayRounds';
import { TodayRounds } from '../components/TodayRounds';
import { fmtDate } from './Sessions';

type Counts = { games: { id: string; session_id: string | null }[]; rounds: { id: string; game_id: string | null; created_at: string }[] };
const RANGES: [Range, string][] = [['week', '週'], ['month', '4週'], ['year', '年']];
const pct = (x: number) => Math.round(x * 1000) / 10;

export function HomeStats({ sessions }: { sessions: StudySession[] | null }) {
  const { state } = useAuth();
  const me = state.status === 'member' ? state.member.display_name : '';
  const [data, setData] = useState<PlayerData | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [range, setRange] = useState<Range>('month');

  useEffect(() => {
    loadPlayerData().then(setData, () => setData({ inputs: [], people: [], aliases: [] }));
    Promise.all([supabase.from('study_games').select('id, session_id'), supabase.from('study_rounds').select('id, game_id, created_at')]).then(([g, r]) => {
      if (!g.error && !r.error) setCounts({ games: g.data as Counts['games'], rounds: r.data as Counts['rounds'] });
    });
  }, []);

  const resolve = useMemo(() => (data ? personResolver(data.people, data.aliases) : (x: string) => x), [data]);
  const myKey = me ? resolve(me) : '';
  const reports = useMemo(() => (data ? buildReports(data.inputs, resolve, true) : null), [data, resolve]);
  const mine = reports?.get(myKey);
  const ai = useMemo(() => (data ? aiSummary(mine) ?? aiSummary(groupReport(data.inputs)) : null), [data, mine]);

  // 局の日付は、その局の勉強会の開催日（無ければ作った日）
  const dates = useMemo(() => {
    if (!counts || !sessions) return [];
    const held = new Map(sessions.map((s) => [s.id, s.held_on]));
    const gs = new Map(counts.games.map((g) => [g.id, g.session_id ? held.get(g.session_id) : undefined]));
    return counts.rounds.map((r) => (r.game_id && gs.get(r.game_id)) || r.created_at.slice(0, 10));
  }, [counts, sessions]);
  const bars = roundBars(dates, range);
  const total = bars.reduce((a, b) => a + b.value, 0);
  const max = Math.max(1, ...bars.map((b) => b.value));

  // 今日の局：AI と分かれた局を、昨日〜3か月前の勉強会から1つずつ
  const today = useMemo(() => {
    if (!data || !counts || !sessions) return null;
    const held = new Map(sessions.map((s) => [s.id, s.held_on]));
    const gs = new Map(counts.games.map((g) => [g.id, g.session_id ? held.get(g.session_id) : undefined]));
    const rg = new Map(data.inputs.map((x) => [x.roundId, x.gameId]));
    const titles = new Map(sessions.map((s) => [s.held_on, s.title]));
    const cards = pickToday(buildQuestions(data.inputs), (rid) => { const g = rg.get(rid); return g ? gs.get(g) : undefined; });
    return { cards, titleOf: (h: string) => titles.get(h) ?? '' };
  }, [data, counts, sessions]);

  const latest = sessions?.[0];
  const latestInfo = useMemo(() => {
    if (!latest || !counts || !data) return null;
    const gids = new Set(counts.games.filter((g) => g.session_id === latest.id).map((g) => g.id));
    const rounds = counts.rounds.filter((r) => r.game_id && gids.has(r.game_id)).length;
    const inputs = data.inputs.filter((x) => x.gameId && gids.has(x.gameId));
    const rep = buildReports(inputs, resolve, false).get(myKey);
    const st = rep ? rep.byPlayers[4].stats.rounds ? rep.byPlayers[4].stats : rep.byPlayers[3].stats : null;
    const a = aiSummary(buildReports(inputs, resolve, true).get(myKey));
    return { games: gids.size, rounds, analyzed: inputs.filter((x) => x.ai.length).length, st, a, line: scoreLine(inputs, (n) => resolve(n) === myKey) };
  }, [latest, counts, data, resolve, myKey]);

  const R = 56, C = 2 * Math.PI * R;
  return (
    <div className="home">
      <header className="home-head">
        <span className="avatar" aria-hidden="true">{(me || '?').slice(0, 1)}</span>
        <div className="grow"><small className="quiet">{greeting()}</small><b>{me ? `${me}さん` : 'ようこそ'}</b></div>
        <Link to="/search" className="search-btn" aria-label="さがす">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          さがす<kbd className="num">⌘K</kbd>
        </Link>
      </header>

      <Rise className="hero card" delay={0.05}>
        <div className="ring">
          <svg width="132" height="132" viewBox="0 0 132 132" aria-hidden="true">
            <circle cx="66" cy="66" r={R} className="ring-bg" />
            <motion.circle cx="66" cy="66" r={R} className="ring-fg" transform="rotate(-90 66 66)" strokeDasharray={C}
              initial={{ strokeDashoffset: C }} animate={{ strokeDashoffset: C - C * (ai?.match ?? 0) }} transition={{ duration: 1.4, delay: 0.2, ease: [0.16, 1, 0.3, 1] }} />
          </svg>
          <div className="ring-text">
            {ai ? <span className="ring-v"><CountUp value={pct(ai.match)} digits={1} /><small>%</small></span> : <span className="ring-v">—</span>}
            <small className="quiet">AI 一致率</small>
          </div>
        </div>
        <div className="hero-side">
          {ai ? <>
            <span className="pill">{mine ? `${myKey}の成績` : 'グループ全体'}</span>
            <b>悪手 <span className="num neg">{pct(ai.bad)}%</span></b>
            <small className="quiet">{ai.type}が判定した <span className="num">{ai.n}</span> 打牌から</small>
          </> : <>
            <span className="pill">まだ解析がありません</span>
            <small className="quiet">NAGA・極雀・Miai・epsilon の解析を取り込むと、AIとの一致率がここに出ます。</small>
          </>}
        </div>
      </Rise>

      {today && today.cards.length > 0 && <Rise delay={0.1} as="div"><TodayRounds cards={today.cards} titleOf={today.titleOf} /></Rise>}

      <Rise className="card chart" delay={0.15}>
        <div className="row between">
          <b>記録した局</b>
          <div className="seg-pills" role="tablist">
            {RANGES.map(([k, l]) => <button key={k} role="tab" aria-selected={range === k} className={range === k ? 'on' : ''} onClick={() => setRange(k)}>{l}</button>)}
          </div>
        </div>
        <div className="big-num"><span className="num">{total}</span><small className="quiet">局</small></div>
        <div className="bars">
          {bars.map((b, i) => (
            <div key={`${range}-${i}`} className="bar-col">
              <motion.span className={`bar ${b.current ? 'cur' : ''}`} initial={{ scaleY: 0 }} animate={{ scaleY: 1, height: Math.max(4, (b.value / max) * 74) }}
                transition={{ duration: 0.55, delay: 0.1 + i * 0.04, ease: EASE }} title={`${b.value}局`} />
              <small>{b.label}</small>
            </div>
          ))}
        </div>
      </Rise>

      {latest && (
        <Rise delay={0.25} as="div">
          <Link to={`/sessions/${latest.id}`} className="card latest">
            <div className="row latest-head">
              <span className="latest-mark">{(latest.title || '会').slice(0, 1)}</span>
              <div className="grow"><b>{latest.title || '（テーマなし）'}</b><small className="quiet">{fmtDate(latest.held_on)}{latest.participants.length ? `・${latest.participants.length}人` : ''}{latestInfo ? `・半荘${latestInfo.games}` : ''}</small></div>
              <svg width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m1 1 6 6-6 6" /></svg>
            </div>
            {latestInfo && (
              <div className="recs">
                {latestInfo.st ? <>
                  <div><small>和了率</small><b className="num">{latestInfo.st.win.d ? pct(latestInfo.st.win.n / latestInfo.st.win.d) : 0}%</b></div>
                  <div><small>一致率</small><b className="num accent">{latestInfo.a ? `${pct(latestInfo.a.match)}%` : '—'}</b></div>
                  <div><small>放銃</small><b className="num neg">{latestInfo.st.dealIn.n}</b></div>
                </> : <>
                  <div><small>局</small><b className="num">{latestInfo.rounds}</b></div>
                  <div><small>解析済み</small><b className="num accent">{latestInfo.analyzed}</b></div>
                  <div><small>半荘</small><b className="num">{latestInfo.games}</b></div>
                </>}
              </div>
            )}
            {latestInfo && latestInfo.line.length > 1 && (
              <svg viewBox="0 0 320 54" width="100%" height="54" role="img" aria-label="局ごとの点数の動き" className="spark">
                <motion.path d={linePath(latestInfo.line, 320, 54)} initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 1.4, delay: 0.5, ease: [0.4, 0, 0.2, 1] }} />
              </svg>
            )}
          </Link>
        </Rise>
      )}
    </div>
  );
}
