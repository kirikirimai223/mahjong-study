// デュプリケート練習：局を選ぶ → 1打ずつ答える（途中で答え合わせはしない） → 最後にAI・実際・ほかの人と見比べる
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { IconBack } from '../components/icons';
import { QuizTabs } from '../components/QuizTabs';
import { tileName, type Tile as T } from '../core/types';
import { aiName } from '../lib/aiName';
import { useMember } from '../lib/auth';
import { roundLabelOf } from '../lib/data';
import { stars } from '../lib/difficulty';
import { buildProblems, canRiichi, handOf, maskFrame, nextStep, orderProblems, sameTile, scoreOf, type DupAnswer, type DupAnswers, type DupProblem, type DupScore } from '../lib/duplicate';
import { mjaiTile } from '../lib/naga';
import { loadPlayerData } from '../lib/playerData';
import { errorText, supabase } from '../lib/supabase';
import { Tile, useTileCss } from '../lib/tiles';
import { ReviewTable } from './ReviewTable';

const WIND = ['東', '南', '西', '北'];
const REL = ['自分', '下家', '対面', '上家'];
const PAGE = 20;
type Run = { answers: DupAnswers; finished: boolean };
type Row = Run & { member_id: string; round_id: string; seat: number };
const windOf = (p: DupProblem) => `${WIND[(p.seat - (p.setup.kyoku % 4) + 4) % 4]}家`;

export function Duplicate() {
  useTileCss();
  const me = useMember();
  const [params] = useSearchParams();
  const [problems, setProblems] = useState<DupProblem[] | null>(null);
  const [runs, setRuns] = useState<Map<string, Run>>(new Map());
  const [err, setErr] = useState('');
  useEffect(() => {
    let off = false;
    (async () => {
      const [d, a] = await Promise.all([
        loadPlayerData(),
        supabase.from('study_duplicate_answers').select('round_id, seat, answers, finished').eq('member_id', me.id),
      ]);
      if (a.error) throw a.error;
      if (off) return;
      setRuns(new Map((a.data as Row[]).map((r) => [`${r.round_id}:${r.seat}`, { answers: r.answers, finished: r.finished }])));
      setProblems(buildProblems(d.inputs));
    })().catch((e) => { if (!off) setErr(errorText(e)); });
    return () => { off = true; };
  }, [me.id]);
  const key = params.get('p');
  const p = key ? problems?.find((x) => x.key === key) : undefined;
  if (err) return <main className="quiz"><QuizTabs /><p className="bad">{err}</p></main>;
  if (!problems) return <main className="quiz"><QuizTabs /><p className="quiet">局を読み込んでいます…</p></main>;
  if (key && !p) return <main className="quiz"><p>この局は見つかりませんでした。<Link to="/quiz/duplicate">一覧へ</Link></p></main>;
  if (p) {
    const run = runs.get(p.key);
    return run?.finished
      ? <Result key={p.key} p={p} mine={run.answers} />
      : <Play key={p.key} p={p} start={run?.answers ?? {}} onChange={(r) => setRuns((m) => new Map(m).set(p.key, r))} />;
  }
  return <List problems={problems} runs={runs} />;
}

function List({ problems, runs }: { problems: DupProblem[]; runs: Map<string, Run> }) {
  const [level, setLevel] = useState<number | 'all'>('all');
  const [humans, setHumans] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const list = useMemo(() => {
    const done = new Set([...runs].filter(([, r]) => r.finished).map(([k]) => k));
    return orderProblems(problems.filter((p) => (level === 'all' || (p.difficulty?.level ?? 0) === level) && (!humans || !p.aiGame)), done);
  }, [problems, runs, level, humans]);
  return (
    <main className="quiz">
      <QuizTabs />
      <h2>デュプリケート</h2>
      <p className="quiet small">同じ局の同じ席を、みんなが1打ずつ答えて見比べます。答え合わせは局の最後にまとめて出ます。</p>
      <div className="dup-filter">
        <select value={level} aria-label="難しさ" onChange={(e) => { setLevel(e.target.value === 'all' ? 'all' : Number(e.target.value)); setLimit(PAGE); }}>
          <option value="all">難しさ：すべて</option>
          {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{stars(n)}</option>)}
          <option value={0}>難しさなし</option>
        </select>
        <label className="small"><input type="checkbox" checked={humans} onChange={(e) => { setHumans(e.target.checked); setLimit(PAGE); }} />勉強会の対局だけ</label>
      </div>
      {!list.length && <p className="quiet">{problems.length ? '当てはまる局がありません。' : 'AIの解析を取り込んだ局があると、ここに出ます。'}</p>}
      <ul className="dup-list">
        {list.slice(0, limit).map((p) => {
          const run = runs.get(p.key);
          const s = run?.finished ? scoreOf(p, run.answers) : null;
          return (
            <li key={p.key}>
              <Link to={`/quiz/duplicate?p=${encodeURIComponent(p.key)}`} className="card dup-item">
                <span className="grow">
                  <b>{roundLabelOf(p.setup.kyoku, p.setup.honba)}・{windOf(p)}</b>
                  <small className="quiet">{p.difficulty ? `${stars(p.difficulty.level)} 勝負所${p.difficulty.split}回・` : ''}{p.steps.length}打</small>
                </span>
                <small className={s ? 'accent' : 'quiet'}>{s ? `一致 ${s.match}/${s.n}` : run ? '途中' : 'まだ'}</small>
              </Link>
            </li>
          );
        })}
      </ul>
      {list.length > limit && <button onClick={() => setLimit(limit + PAGE)}>もっと見る（あと{list.length - limit}局）</button>}
      <p className="quiet small">難しさは、2つ以上のAIで解析した局だけに付きます。</p>
    </main>
  );
}

function Play({ p, start, onChange }: { p: DupProblem; start: DupAnswers; onChange: (r: Run) => void }) {
  const me = useMember();
  const [answers, setAnswers] = useState(start);
  const [sel, setSel] = useState<number | null>(null);
  const [riichi, setRiichi] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const i = nextStep(p, answers);
  const step = p.steps[i];
  // 保存は順番に1つずつ（前の保存が後から届いて、新しい答えを消さないように）
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const save = (a: DupAnswers, finished: boolean) => {
    const job = queue.current.then(async () => {
      const { error } = await supabase.from('study_duplicate_answers')
        .upsert({ member_id: me.id, round_id: p.roundId, seat: p.seat, answers: a, finished }, { onConflict: 'member_id,round_id,seat' });
      if (error) throw error;
      setErr('');
    });
    queue.current = job.catch(() => {});
    return job;
  };
  const finish = async (a: DupAnswers) => {
    setBusy(true);
    try { await save(a, true); onChange({ answers: a, finished: true }); } catch (e) { setErr(errorText(e)); setBusy(false); }
  };
  const tiles = step ? handOf(step.frame) : [];
  const tile = sel != null ? tiles[sel] : null;
  const able = !!step && tile != null && canRiichi(p, step.frame, tile);
  function answer() {
    if (!step || tile == null) return;
    const ans: DupAnswer = { tile, riichi: able && riichi };
    const a = { ...answers, [step.frame.discardIndex]: ans };
    setAnswers(a); setSel(null); setRiichi(false);
    if (nextStep(p, a) >= p.steps.length) finish(a);
    else { onChange({ answers: a, finished: false }); save(a, false).catch((e) => setErr(errorText(e))); }
  }
  const head = (
    <p className="row between"><Link to="/quiz/duplicate" className="back-link"><IconBack />局の一覧</Link><small className="num quiet dup-count">{Math.min(i + 1, p.steps.length)}/{p.steps.length}</small></p>
  );
  if (!step) {
    return (
      <main className="quiz">
        {head}
        {err && <p className="bad">保存できませんでした：{err}</p>}
        {busy ? <p className="quiet">保存しています…</p> : <button className="primary" onClick={() => finish(answers)}>{err ? 'もう一度保存して結果を見る' : '結果を見る'}</button>}
      </main>
    );
  }
  const f = step.frame;
  const drawn = f.seats[p.seat].drawn !== undefined;
  return (
    <main className="quiz dup-play">
      {head}
      <div className="quiz-prog"><i style={{ width: `${(i / p.steps.length) * 100}%` }} /></div>
      <ReviewTable frame={maskFrame(f)} names={[0, 1, 2, 3].map((x) => REL[(x - p.seat + 4) % 4])} setup={{ ...p.setup, doraIndicators: step.dora }} view={p.seat} randomized={[]} naga={undefined} nagaType={0} />
      <div className="quiz-hand">
        {tiles.map((t, k) => (
          <button key={`${f.discardIndex}-${k}`} className={`qt ${k === tiles.length - 1 && drawn ? 'drawn' : ''} ${sel === k ? 'sel' : ''}`} aria-label={`${tileName(t)}を切る`} aria-pressed={sel === k} onClick={() => { setSel(k); setRiichi(false); }}>
            <Tile t={t} />
          </button>
        ))}
      </div>
      <p className="quiet small center">{f.discardIndex + 1}打目・{drawn ? 'いちばん右がツモ牌' : '鳴いた直後の打牌'}</p>
      <div className="dup-riichi">
        {able && (
          <div className="seg-pills" role="group" aria-label="立直">
            <button className={riichi ? '' : 'on'} aria-pressed={!riichi} onClick={() => setRiichi(false)}>立直しない</button>
            <button className={riichi ? 'on' : ''} aria-pressed={riichi} onClick={() => setRiichi(true)}>立直する</button>
          </div>
        )}
      </div>
      <button className={`primary quiz-main ${tile == null ? 'off' : ''}`} disabled={tile == null} onClick={answer}>{tile == null ? '切る牌を選んでください' : `${tileName(tile)}を切る${able && riichi ? '（立直）' : ''}`}</button>
      {err && <p className="bad small">保存できませんでした：{err}（次の打牌でもう一度保存します）</p>}
      <small className="quiet">答えたあとは、実際の牌譜どおりに進みます。</small>
    </main>
  );
}

function Result({ p, mine }: { p: DupProblem; mine: DupAnswers }) {
  const me = useMember();
  const [others, setOthers] = useState<{ id: string; name: string; answers: DupAnswers }[]>([]);
  const [err, setErr] = useState('');
  useEffect(() => {
    let off = false;
    Promise.all([
      supabase.from('study_duplicate_answers').select('member_id, answers, finished').eq('round_id', p.roundId).eq('seat', p.seat),
      supabase.from('study_members').select('id, display_name'),
    ]).then(([a, m]) => {
      if (off) return;
      if (a.error || m.error) return setErr(errorText(a.error ?? m.error));
      const names = new Map((m.data as { id: string; display_name: string }[]).map((x) => [x.id, x.display_name]));
      setOthers((a.data as Row[]).filter((x) => x.finished && x.member_id !== me.id).map((x) => ({ id: x.member_id, name: names.get(x.member_id) ?? 'メンバー', answers: x.answers })));
    });
    return () => { off = true; };
  }, [p, me.id]);
  const real: DupAnswers = useMemo(() => Object.fromEntries(p.steps.map((s) => [s.frame.discardIndex, { tile: s.frame.tile, riichi: s.frame.riichi }])), [p]);
  const hasLoss = p.lossType >= 0;
  const board: { id: string; name: string; s: DupScore }[] = [
    { id: 'me', name: 'あなた', s: scoreOf(p, mine) },
    ...others.map((o) => ({ id: o.id, name: o.name, s: scoreOf(p, o.answers) })),
    { id: 'real', name: `${p.names[p.seat]}（実際）`, s: scoreOf(p, real) },
  ];
  board.sort((a, b) => b.s.match - a.s.match || (a.s.loss ?? 0) - (b.s.loss ?? 0));
  const base = aiName(p.types[p.base]);
  return (
    <main className="quiz">
      <p className="row between"><Link to="/quiz/duplicate" className="back-link"><IconBack />局の一覧</Link><Link to={`/rounds/${p.roundId}/review`}>振り返りで開く</Link></p>
      <h2>{roundLabelOf(p.setup.kyoku, p.setup.honba)}・{windOf(p)}</h2>
      {p.difficulty && <p className="quiet small">難しさ {stars(p.difficulty.level)}・勝負所{p.difficulty.split}回</p>}
      {err && <p className="bad">ほかの人の答えを読めませんでした：{err}</p>}
      <section className="card">
        <table className="dup-board">
          <thead><tr><th>答えた人</th><th>一致</th>{hasLoss && <th>損失（{p.lossUnit}）</th>}</tr></thead>
          <tbody>
            {board.map((b) => (
              <tr key={b.id} className={b.id === 'me' ? 'me' : ''}>
                <th>{b.name}</th><td className="num">{b.s.match}/{b.s.n}</td>{hasLoss && <td className="num">{b.s.loss == null ? '―' : b.s.loss.toFixed(1)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
        <small className="quiet">一致は{base}の1番手と同じ牌だった数{hasLoss ? `、損失は${aiName(p.types[p.lossType])}の予測損失の合計` : ''}です。</small>
        {!others.length && !err && <p className="quiet small">ほかの人はまだ解いていません。</p>}
      </section>
      <ol className="dup-steps">
        {p.steps.map((s) => {
          const k = s.frame.discardIndex;
          const a = mine[k];
          const best = s.decision?.pred[p.base];
          const picks: { who: string; tile: T; riichi: boolean }[] = [
            ...(a ? [{ who: 'あなた', ...a }] : []),
            { who: '実際', ...real[k] },
            ...p.types.flatMap((t, ti) => {
              const tile = mjaiTile(s.decision?.pred[ti] ?? '');
              return tile == null ? [] : [{ who: aiName(t), tile, riichi: (s.decision?.riichi[ti] ?? 0) >= 0.5 }];
            }),
            ...others.flatMap((o) => (o.answers[k] ? [{ who: o.name, ...o.answers[k] }] : [])),
          ];
          return (
            <li key={k} className={`card ${a && best && !sameTile(best, a.tile) ? 'ng' : ''}`}>
              <div className="row between"><b>{k + 1}打目{s.split && <em>勝負所</em>}</b><Link to={`/rounds/${p.roundId}/review?p=${p.seat}-${k}`} className="small">この局面を見る</Link></div>
              <div className="dup-picks">
                {picks.map((x, n) => <span key={n} className={n === 0 && a ? 'me' : ''}><small>{x.who}</small><Tile t={x.tile} cls="sm" />{x.riichi && <small>立直</small>}</span>)}
              </div>
            </li>
          );
        })}
      </ol>
    </main>
  );
}
