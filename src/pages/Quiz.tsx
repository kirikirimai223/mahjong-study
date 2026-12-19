// 何切る問題集：グループの AI 解析の悪手から出題する。答えは人ごとに残す
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { EASE } from '../components/motion';
import { QuizTabs } from '../components/QuizTabs';
import { tileName, type Tile as T } from '../core/types';
import { useMember } from '../lib/auth';
import { roundLabelOf } from '../lib/data';
import { mjaiTile, tileToMjai } from '../lib/naga';
import { loadPlayerData } from '../lib/playerData';
import { buildQuestions, isCorrect, orderQuestions, type QuizQuestion } from '../lib/quiz';
import { errorText, supabase } from '../lib/supabase';
import { Tile, useTileCss } from '../lib/tiles';

const SET = 10;
const WIND = ['東', '南', '西', '北'];
type Answer = { correct: boolean | null; later: boolean };
type Meta = { label: string; when: string; conclusion: string };
type Spark = { id: number; x0: number; y0: number; x1: number; y1: number; s: number; c: string; d: number };
const SPARK_COLORS = ['var(--accent)', 'var(--sub)', 'var(--ink)', 'var(--pos)'];
let sparkId = 0;
/** 切った牌（from）から連続正解の数（to）へ飛ぶ光の粒 */
function makeSparks(from: DOMRect, to: DOMRect): Spark[] {
  const cx = from.left + from.width / 2, cy = from.top + from.height / 3;
  const tx = to.left + to.width - 14, ty = to.top + to.height / 2;
  return Array.from({ length: 14 }, (_, k) => {
    const jx = (Math.random() - 0.5) * 40, jy = -Math.random() * 36;
    return { id: ++sparkId, x0: cx + jx, y0: cy + jy, x1: tx + jx / 8, y1: ty + jy / 10, s: 4 + Math.random() * 5, c: SPARK_COLORS[k % 4], d: k * 0.035 };
  });
}
const pct = (p: number) => `${Math.round(p * 100)}%`;
const nameOf = (m: string) => { const t = mjaiTile(m); return t == null ? m : tileName(t as T); };

export function Quiz() {
  useTileCss();
  const me = useMember();
  const [qs, setQs] = useState<QuizQuestion[] | null>(null);
  const [answers, setAnswers] = useState<Map<string, Answer>>(new Map());
  const [meta, setMeta] = useState<Record<string, Meta>>({});
  const [err, setErr] = useState('');
  const [seed] = useState(() => Math.floor(Math.random() * 1e6));
  const [order, setOrder] = useState<QuizQuestion[]>([]);
  const [i, setI] = useState(0);
  const [sel, setSel] = useState<number | null>(null);
  const [answered, setAnswered] = useState(false);
  const [streak, setStreak] = useState(0);
  const [tries, setTries] = useState(0);
  // 正解したときのきらめき：切った牌から連続正解の数へ光の粒が飛び、着いたら数が増える
  const [shownStreak, setShownStreak] = useState(0);
  const [sparks, setSparks] = useState<Spark[]>([]);
  const streakEl = useRef<HTMLSpanElement>(null);
  const handEl = useRef<HTMLDivElement>(null);
  const sparkTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(sparkTimer.current), []);
  const [params] = useSearchParams();
  const pick = params.get('q');

  useEffect(() => {
    (async () => {
      const [d, a] = await Promise.all([
        loadPlayerData(),
        supabase.from('study_quiz_answers').select('round_id, position_key, correct, later').eq('member_id', me.id),
      ]);
      const list = buildQuestions(d.inputs);
      const ans = new Map<string, Answer>();
      for (const x of (a.data ?? []) as { round_id: string; position_key: string; correct: boolean | null; later: boolean }[]) ans.set(`${x.round_id}:${x.position_key}`, { correct: x.correct, later: x.later });
      setAnswers(ans); setQs(list);
      // ホームの「今日の局」から来たときは、その問題を最初に出す
      const ordered = orderQuestions(list, ans, seed);
      const first = pick ? ordered.find((x) => x.key === pick) : undefined;
      setOrder((first ? [first, ...ordered.filter((x) => x !== first)] : ordered).slice(0, SET));
      // 出典（局・勉強会の日）と、その局面の結論
      const rids = [...new Set(list.map((q) => q.roundId))];
      if (!rids.length) return;
      const [r, p] = await Promise.all([
        supabase.from('study_rounds').select('id, game_id, kyoku, honba').in('id', rids),
        supabase.from('study_positions').select('round_id, seat, discard_index, conclusion').in('round_id', rids),
      ]);
      const rounds = (r.data ?? []) as { id: string; game_id: string | null; kyoku: number; honba: number }[];
      const gids = [...new Set(rounds.map((x) => x.game_id).filter(Boolean))] as string[];
      const g = gids.length ? await supabase.from('study_games').select('id, session_id').in('id', gids) : { data: [] };
      const sids = [...new Set(((g.data ?? []) as { session_id: string | null }[]).map((x) => x.session_id).filter(Boolean))] as string[];
      const s = sids.length ? await supabase.from('study_sessions').select('id, held_on').in('id', sids) : { data: [] };
      const held = new Map(((s.data ?? []) as { id: string; held_on: string }[]).map((x) => [x.id, x.held_on]));
      const gs = new Map(((g.data ?? []) as { id: string; session_id: string | null }[]).map((x) => [x.id, x.session_id ? held.get(x.session_id) ?? '' : '']));
      const concl = new Map(((p.data ?? []) as { round_id: string; seat: number; discard_index: number; conclusion: string }[]).map((x) => [`${x.round_id}:${x.seat}-${x.discard_index}`, x.conclusion]));
      const m: Record<string, Meta> = {};
      for (const q of list) {
        const rd = rounds.find((x) => x.id === q.roundId);
        const when = rd?.game_id ? gs.get(rd.game_id) ?? '' : '';
        m[q.key] = { label: rd ? roundLabelOf(rd.kyoku, rd.honba) : roundLabelOf(q.kyoku, q.honba), when: when ? when.slice(5).replace('-', '/') : '', conclusion: concl.get(q.key) ?? '' };
      }
      setMeta(m);
    })().catch((e) => setErr(errorText(e)));
  }, [me.id, seed, pick]);

  const q = order[i];
  const tiles = useMemo(() => (q ? [...q.hand, ...(q.drawn != null ? [q.drawn] : [])] : []), [q]);
  const right = answered && sel != null && q ? isCorrect(q, tiles[sel]) : false;
  const bestIdx = q ? tiles.findIndex((t) => isCorrect(q, t)) : -1;

  async function save(a: Answer, picked: number | null) {
    if (!q) return;
    setAnswers(new Map(answers).set(q.key, a));
    const { error } = await supabase.from('study_quiz_answers').upsert({ member_id: me.id, round_id: q.roundId, position_key: q.positionKey, picked, correct: a.correct, later: a.later, answered_at: new Date().toISOString() }, { onConflict: 'member_id,round_id,position_key' });
    if (error) setErr(errorText(error));
  }
  function main() {
    if (!q) return;
    if (answered) { setAnswered(false); setSel(null); setI(i + 1); return; }
    if (sel == null) return;
    const ok = isCorrect(q, tiles[sel]);
    setAnswered(true); setTries(tries + 1); setStreak(ok ? streak + 1 : 0);
    window.clearTimeout(sparkTimer.current);
    const from = handEl.current?.querySelector('.qt.sel')?.getBoundingClientRect();
    const to = streakEl.current?.getBoundingClientRect();
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (ok && from && to && !calm) {
      setSparks(makeSparks(from, to));
      sparkTimer.current = window.setTimeout(() => { setShownStreak(streak + 1); sparkTimer.current = window.setTimeout(() => setSparks([]), 500); }, 780);
    } else { setSparks([]); setShownStreak(ok ? streak + 1 : 0); }
    save({ correct: ok, later: false }, tiles[sel]);
  }
  function later() { save({ correct: null, later: true }, null); setAnswered(false); setSel(null); setI(i + 1); }
  function again() { if (qs) { setOrder(orderQuestions(qs, answers, seed + i + 1).slice(0, SET)); setI(0); setAnswered(false); setSel(null); } }

  if (err) return <main><p className="bad">{err}</p></main>;
  if (!qs) return <main><p className="quiet">問題を作っています…</p></main>;
  if (!qs.length) return <main className="quiz"><QuizTabs /><h2>何切る問題集</h2><p className="quiet">AIの解析を取り込んだ局に「悪手」（NAGAの損失悪手か、実際の打牌をAIが選ぶ割合が5%未満の手）があると、ここに問題が出ます。</p></main>;
  if (!q) {
    const solved = order.filter((x) => answers.get(x.key)?.correct).length;
    return (
      <main className="quiz">
        <QuizTabs />
        <div className="quiz-done card">
          <b>{order.length}問のうち <span className="num accent">{solved}</span> 問、AIと同じでした</b>
          <p className="quiet small">ぜんぶで {qs.length} 問あります。まだの問題・あとで解く問題から出します。</p>
          <button className="primary" onClick={again}>次の{SET}問</button>
        </div>
      </main>
    );
  }
  const m = meta[q.key];
  const ranking = q.ranking.slice(0, 4);
  const mine = sel != null ? tiles[sel] : null;
  if (answered && mine != null && !ranking.some((r) => mjaiTile(r.tile) != null && isCorrect({ ...q, best: r.tile }, mine))) {
    const r = q.ranking.find((x) => isCorrect({ ...q, best: x.tile }, mine));
    ranking.push({ tile: r?.tile ?? tileToMjai(mine), p: r?.p ?? 0 });
  }
  return (
    <main className="quiz">
      <QuizTabs />
      <div className="quiz-top">
        <span ref={streakEl} className={`streak num${sparks.length ? ' lit' : ''}`} aria-label={`${streak}問連続`}><motion.b key={shownStreak} initial={{ scale: shownStreak ? 1.45 : 1 }} animate={{ scale: 1 }} transition={{ duration: 0.4, ease: EASE }}>{shownStreak}</motion.b><i aria-hidden="true">問連続</i></span>
        <span className="quiet small">みんなの悪手から出題</span>
        <span className="num quiet small qno">{i + 1}/{order.length}</span>
      </div>
      <div className="quiz-prog"><motion.i animate={{ width: `${((i + (answered ? 1 : 0)) / order.length) * 100}%` }} transition={{ duration: 0.4, ease: EASE }} /></div>
      <h2>何を切る？</h2>
      <p className="quiet small">出典：{q.name}{m?.when ? ` ${m.when}` : ''}</p>
      <div className="quiz-info">
        <span><small>局</small><b>{m?.label ?? roundLabelOf(q.kyoku, q.honba)}</b></span>
        <span><small>自風</small><b>{WIND[(q.seat - (q.kyoku % 4) + 4) % 4]}家</b></span>
        <span><small>巡目</small><b className="num">{q.turn}</b></span>
        <span><small>ドラ表示</small><b className="dora">{q.dora.map((t, k) => <Tile key={k} t={t} cls="sm" />)}</b></span>
      </div>
      <motion.div ref={handEl} className="quiz-hand" key={`${q.key}-${tries}`} animate={answered && !right ? { x: [0, -6, 6, -3, 3, 0] } : { x: 0 }} transition={{ duration: 0.45 }}>
        {tiles.map((t, k) => (
          <button key={k} className={`qt ${k === tiles.length - 1 && q.drawn != null ? 'drawn' : ''} ${sel === k ? 'sel' : ''} ${answered && k === bestIdx ? 'best' : ''} ${answered && k !== bestIdx && k !== sel ? 'dim' : ''}`}
            aria-label={`${tileName(t)}を切る`} aria-pressed={sel === k} disabled={answered} onClick={() => setSel(k)}>
            <Tile t={t} />
          </button>
        ))}
      </motion.div>
      <p className="quiet small center">{q.drawn != null ? 'いちばん右がツモ牌' : '鳴いた直後の打牌'}</p>
      <AnimatePresence mode="wait">
        {answered && (
          <motion.section key="res" className={`card quiz-res ${right ? 'ok' : 'ng'}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.35, ease: EASE }}>
            <div className="row between">
              <b>{right ? 'AIと同じ' : `AIのおすすめは ${nameOf(q.best)}`}</b>
              <small className="quiet">{right ? `連続 ${streak} 問` : `実際は ${nameOf(q.real)}（${pct(q.realP)}）`}</small>
            </div>
            <div className="quiz-bars">
              {ranking.map((r, k) => {
                const isMine = mine != null && r.tile && isCorrect({ ...q, best: r.tile }, mine);
                return (
                  <div key={r.tile + k} className={`qb ${k === 0 ? 'top' : ''} ${isMine ? 'mine' : ''}`}>
                    <span>{nameOf(r.tile)}{isMine && <em>あなた</em>}</span>
                    <span className="qb-track"><motion.i initial={{ scaleX: 0 }} animate={{ scaleX: 1 }} style={{ width: pct(r.p) }} transition={{ duration: 0.6, delay: 0.1 + k * 0.12, ease: EASE }} /></span>
                    <span className="num">{pct(r.p)}</span>
                  </div>
                );
              })}
            </div>
            {m?.conclusion && <p className="quiz-note">結論：{m.conclusion}</p>}
            <small className="quiet">{q.type} の評価</small>
          </motion.section>
        )}
      </AnimatePresence>
      {sparks.map((k) => (
        <motion.i key={k.id} className="quiz-spark" aria-hidden="true" style={{ background: k.c, width: k.s, height: k.s }}
          initial={{ x: k.x0, y: k.y0, opacity: 1, scale: 1 }} animate={{ x: k.x1, y: k.y1, opacity: [1, 1, 0], scale: 0.4 }}
          transition={{ x: { duration: 0.75, delay: k.d, ease: [0.6, 0, 0.25, 1] }, y: { duration: 0.75, delay: k.d, ease: [0.1, 0.7, 0.3, 1] }, scale: { duration: 0.75, delay: k.d }, opacity: { duration: 0.85, delay: k.d, times: [0, 0.8, 1] } }} />
      ))}
      <button className={`primary quiz-main ${sel == null && !answered ? 'off' : ''}`} onClick={main} disabled={sel == null && !answered}>{answered ? (i + 1 < order.length ? '次の問題' : '結果を見る') : sel == null ? '切る牌を選んでください' : `${tileName(tiles[sel])}を切る`}</button>
      <div className="row between quiz-sub">
        {!answered ? <button className="link" onClick={later}>あとで解く</button> : <span />}
        <Link to={`/rounds/${q.roundId}/review?p=${q.positionKey}`}>この局を振り返りで開く</Link>
      </div>
    </main>
  );
}
