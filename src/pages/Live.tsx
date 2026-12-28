// 当日モード：テレビ・大きな画面に今の局を出す。どの端末からでも局を進められる（Realtime で全員の画面が追う）
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { EASE } from '../components/motion';
import type { TenhouJson } from '../core/tenhou';
import { roundOrder, ROUND_LIST_COLS, type Game, type RoundListRow } from '../lib/data';
import { liveFlags, liveRound, rankOrder, splitPoints } from '../lib/live';
import { mergeNaga, type NagaKyoku } from '../lib/naga';
import { errorText, supabase, type StudySession } from '../lib/supabase';
import { fmtDate } from './Sessions';

type LiveSession = StudySession & { live_round_id: string | null };
type Ai = { reportId: string; types: string[]; kyoku: NagaKyoku };
const WIND = ['東', '南', '西', '北'];
const short = (label: string) => label.replace('一局', '1').replace('二局', '2').replace('三局', '3').replace('四局', '4').replace(/ (\d+)本場/, '-$1');
const fmt = (n: number) => n.toLocaleString('en-US');

export function Live() {
  const { id } = useParams();
  const [s, setS] = useState<LiveSession | null>(null);
  const [games, setGames] = useState<Game[]>([]);
  const [rounds, setRounds] = useState<RoundListRow[]>([]);
  const [ai, setAi] = useState<Record<string, Ai | null>>({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const loadSession = useCallback(async () => {
    const r = await supabase.from('study_sessions').select('*').eq('id', id!).maybeSingle();
    if (r.error) return setErr(errorText(r.error));
    if (!r.data) return setErr('この勉強会は見つかりませんでした');
    setS(r.data as LiveSession);
  }, [id]);
  useEffect(() => {
    (async () => {
      await loadSession();
      const g = await supabase.from('study_games').select('*').eq('session_id', id!).order('created_at');
      if (g.error) return setErr(errorText(g.error));
      setGames(g.data as Game[]);
      const gids = (g.data as Game[]).map((x) => x.id);
      if (!gids.length) return;
      const r = await supabase.from('study_rounds').select(ROUND_LIST_COLS).in('game_id', gids);
      if (r.error) return setErr(errorText(r.error));
      setRounds(r.data as RoundListRow[]);
      const rids = (r.data as RoundListRow[]).map((x) => x.id);
      if (!rids.length) return;
      const rv = await supabase.from('study_ai_reviews').select('round_id, naga').in('round_id', rids).not('naga', 'is', null).order('created_at', { ascending: false });
      const by = new Map<string, Ai[]>();
      for (const x of (rv.data ?? []) as { round_id: string; naga: Ai }[]) by.set(x.round_id, [...(by.get(x.round_id) ?? []), x.naga]);
      setAi(Object.fromEntries(rids.map((rid) => [rid, mergeNaga(by.get(rid) ?? [])])));
    })();
    // ほかの端末で局を進めたら追う（Realtime。つながらないときのために 15 秒ごとにも見る）
    const ch = supabase.channel(`live-${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'study_sessions', filter: `id=eq.${id}` }, (p) => setS((old) => (old ? { ...old, ...(p.new as LiveSession) } : old)))
      .subscribe();
    const t = window.setInterval(loadSession, 15000);
    return () => { supabase.removeChannel(ch); window.clearInterval(t); };
  }, [id, loadSession]);

  // 半荘の順 → 局の順に並べる
  const ordered = useMemo(() => games.flatMap((g) => rounds.filter((r) => r.game_id === g.id && r.tenhou_json).sort(roundOrder)), [games, rounds]);
  const idx = Math.max(0, ordered.findIndex((r) => r.id === s?.live_round_id));
  const cur = ordered[idx];
  const game = games.find((g) => g.id === cur?.game_id);
  const inGame = ordered.filter((r) => r.game_id === cur?.game_id);
  const lr = cur ? liveRound(cur.tenhou_json as TenhouJson) : null;
  const flags = liveFlags(cur ? ai[cur.id]?.kyoku : null, (cur && ai[cur.id]?.types[0]) || '');
  const after = lr ? lr.start.map((p, i) => p + lr.deltas[i]) : [];
  const order = lr ? rankOrder(after) : [];

  // 局が変わったら、ドットの波を下から上へ流す（Inspora の「Dither waves」を参考に。最初に開いたときは流さない）
  const [wave, setWave] = useState(0);
  const prevId = useRef<string | undefined>(undefined);
  useEffect(() => {
    const id = cur?.id;
    if (prevId.current && id && id !== prevId.current) setWave((w) => w + 1);
    if (id) prevId.current = id;
  }, [cur?.id]);

  async function go(to: number) {
    const r = ordered[to];
    if (!r || !s) return;
    setBusy(true);
    setS({ ...s, live_round_id: r.id }); // 先に自分の画面を進める
    const { error } = await supabase.from('study_sessions').update({ live_round_id: r.id, live_updated_at: new Date().toISOString() }).eq('id', s.id);
    if (error) setErr(errorText(error));
    setBusy(false);
  }

  if (err) return <main><p className="bad">{err}</p><Link to={`/sessions/${id}`}>勉強会へ</Link></main>;
  return (
    <div className="live">
      {wave > 0 && <div key={wave} className="live-wave" aria-hidden="true"><i /></div>}
      <header className="live-head">
        <span className="live-badge"><i aria-hidden="true" />LIVE</span>
        <div className="live-where">{s ? `${fmtDate(s.held_on)} ${s.title}` : ''}　<b>{game?.name ?? ''}</b></div>
        <div className="live-round">
          <AnimatePresence mode="popLayout">
            <motion.span key={cur?.id ?? 'none'} initial={{ opacity: 0, y: 14, filter: 'blur(6px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }} exit={{ opacity: 0, y: -14 }} transition={{ duration: 0.45, ease: EASE }}>
              {cur ? cur.label.replace(/ \d+本場/, '') : '局がありません'}
            </motion.span>
          </AnimatePresence>
          {cur && <span className="num">{cur.honba}本場</span>}
        </div>
        <Link to={`/sessions/${id}`} className="live-close" aria-label="当日モードを閉じる">×</Link>
      </header>

      {!cur && <p className="quiet">牌譜（天鳳形式）のある局がまだありません。</p>}
      {cur && lr && (
        <div className="live-body">
          <div className="live-board" style={{ height: `${order.length * 92}px` }}>
            {[0, 1, 2, 3].map((seat) => {
              const rank = order.indexOf(seat);
              const d = lr.deltas[seat];
              return (
                <motion.div key={seat} className={`live-row ${rank === 0 ? 'top' : ''}`} animate={{ y: rank * 92 }} transition={{ type: 'spring', stiffness: 220, damping: 26 }}>
                  <span className="num lr-rank">{rank + 1}</span>
                  <span className="lr-av">{lr.names[seat].slice(0, 1)}</span>
                  <div className="lr-name"><b>{lr.names[seat]}</b><small>{WIND[(seat - lr.dealer + 4) % 4]}家{seat === lr.dealer ? '・親' : ''}</small></div>
                  <div className="lr-pt">
                    <span className="num">{fmt(after[seat])}</span>
                    <AnimatePresence>
                      {d !== 0 && <motion.span key={`${cur.id}-${seat}`} className={`num lr-delta ${d > 0 ? 'p' : 'm'}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ delay: 0.3 }}>{d > 0 ? '+' : ''}{fmt(d)}</motion.span>}
                    </AnimatePresence>
                  </div>
                </motion.div>
              );
            })}
          </div>
          <div className="live-side">
            <motion.section key={cur.id} className={`live-ev ${lr.kind}`} initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, ease: EASE }}>
              <div className="ev-head">{lr.head}</div>
              <div className="ev-main num">{splitPoints(lr.main).map((t, i) => <span key={i}>{t}</span>)}</div>
              <div className="ev-tags">{lr.tags.map((t, i) => <span key={i}>{t}</span>)}</div>
            </motion.section>
            <section className="live-flags">
              <div className="row between"><span>この局でAIと分かれた打牌</span><Link to={`/rounds/${cur.id}/review`}>あとで振り返る</Link></div>
              {flags.length === 0 && <p className="quiet">{ai[cur.id] ? '悪手はありませんでした' : 'この局はまだ解析がありません'}</p>}
              {flags.map((f, i) => (
                <motion.div key={`${cur.id}-${i}`} className="lf" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 + i * 0.12 }}>
                  <i aria-hidden="true" /><b>{lr.names[f.seat]}</b><span>{f.turn}打目 {f.real}切り（AIは{f.best}）</span><span className="num">{f.p < 0.01 ? '1%未満' : `${Math.round(f.p * 100)}%`}</span>
                </motion.div>
              ))}
            </section>
          </div>
        </div>
      )}

      {cur && (
        <footer className="live-foot">
          <div className="live-tl">
            {inGame.map((r) => {
              const k = ordered.indexOf(r);
              return (
                <button key={r.id} className={`tl ${k === idx ? 'on' : k < idx ? 'past' : ''}`} onClick={() => go(k)} disabled={busy} aria-label={`${r.label}を出す`}>
                  <span aria-hidden="true" /><small>{short(r.label)}</small>
                </button>
              );
            })}
          </div>
          <button className="live-prev" onClick={() => go(idx - 1)} disabled={busy || idx === 0} aria-label="前の局">‹</button>
          <button className="primary live-next" onClick={() => go(idx + 1)} disabled={busy || idx >= ordered.length - 1}>次の局へ<small>スマホからも進められます</small></button>
        </footer>
      )}
    </div>
  );
}
