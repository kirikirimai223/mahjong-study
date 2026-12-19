// jandemy の中で Miai を動かす画面（試作）
//   MiaiAnalyze：半荘の牌譜を、選んだ人の目で Miai に解析させ、局ごとの解析として保存する
//   WhatIfPanel：振り返りの局面で、牌や点数などを変えて Miai に解析し直し、変え方ごとに比べる（もしも局面）
// エンジン（約1MB）と重み（約49MB）は、使うときに初めて読み込む
import { aiName } from '../lib/aiName';
import { useEffect, useMemo, useState } from 'react';
import { Tile } from '../lib/tiles';
import { mjaiTile } from '../lib/naga';
import { errorText } from '../lib/supabase';
import { eastOnlyOf, isSanma, localTypeName, MIAI_BOTS, seatRoundEvents, toggleBot, type MiaiBot } from '../lib/mikiri';
import { jobLine, roundLabel, useMiaiJob, type MiaiJob } from '../lib/miaiJob';
import { applyEdits, countEdits, decisionAt, NO_EDITS, whatIfRows, type WhatIfEdits } from '../lib/whatIf';
import { loadWhatIf, saveResult, saveWhatIf, whatIfKey, type Eval, type Pattern } from '../lib/whatIfStore';
import { WhatIfEditor } from './WhatIfEditor';
import type { EngineProgress } from '../lib/miaiEngine';

const loadEngine = () => import('../lib/miaiEngine');
const BOTS = Object.keys(MIAI_BOTS) as MiaiBot[];

/** Miai の重みを使うときの表記（Miai Model License 1.0 の求め） */
export function MiaiCredit() {
  return (
    <small className="quiet miai-credit">
      モデル：<a href="https://riichi.miai.moe/" target="_blank" rel="noreferrer">Miai Mahjong by nanomena</a>（<a href="/mikiri/MODEL-LICENSE.txt" target="_blank" rel="noreferrer">Miai Model License 1.0</a>）。
      計算はこの端末の中でします（初めてのときだけ約50MBを読み込みます）
    </small>
  );
}

const progressText = (p: EngineProgress | null) => {
  if (!p) return '';
  if (p.stage === 'download') return `Miaiのモデルを読み込んでいます（${p.total ? Math.round((p.done / p.total) * 100) : 0}%）`;
  if (p.stage === 'start') return 'Miaiを準備しています';
  return `解析しています（${p.done}/${p.total ?? '?'}）`;
};
const backendName = (b: string | null) => (b === 'webgpu' ? 'WebGPU' : b === 'wasm' ? 'WebAssembly' : b ?? '');
const secs = (ms: number) => (ms < 60000 ? `${(ms / 1000).toFixed(1)}秒` : `${Math.floor(ms / 60000)}分${Math.round((ms % 60000) / 1000)}秒`);

function BotSelect({ bot, setBot, disabled }: { bot: MiaiBot; setBot: (b: MiaiBot) => void; disabled?: boolean }) {
  return (
    <select value={bot} disabled={disabled} onChange={(e) => setBot(e.target.value as MiaiBot)} aria-label="Miaiのモデル">
      {BOTS.map((b) => <option key={b} value={b}>{MIAI_BOTS[b].label}</option>)}
    </select>
  );
}

type RoundRef = { id: string; kyoku: number; honba: number };

const MARK = { wait: '・', run: '…', done: '✓', error: '×' } as const;
/** 解析の進み具合：局ごとに、モデルの印（✓ 済み、… 解析中、× 失敗） */
export function MiaiJobView({ job }: { job: MiaiJob }) {
  const rows: { id: string; label: string; tasks: MiaiJob['tasks'] }[] = [];
  for (const t of job.tasks) {
    const last = rows[rows.length - 1];
    if (last?.id === t.roundId) last.tasks.push(t);
    else rows.push({ id: t.roundId, label: roundLabel(t.kyoku, t.honba), tasks: [t] });
  }
  return (
    <div className="miai-job">
      <div className="row between">
        <small>{jobLine(job)}{job.running && !job.stopping && job.total ? `（判断 ${job.done}/${job.total}）` : ''}</small>
        {job.running && !job.stopping && <button type="button" className="link" onClick={() => { void import('../lib/miaiEngine').then((e) => e.stopMiaiJob()); }}>止める</button>}
      </div>
      {job.running && <small className="quiet">アプリを閉じても、次に開いたときに続きから再開します</small>}
      <ul className="miai-job-rounds">
        {rows.map((r) => (
          <li key={r.id} className={r.tasks.every((t) => t.state === 'done') ? 'done' : ''}>
            {r.label} {r.tasks.map((t) => <span key={t.bot} className={`mj-${t.state}`} title={t.error}>{t.bot}{MARK[t.state]}</span>)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 半荘の牌譜を、jandemy の中で Miai に解析させて、局ごとの解析として付ける */
export function MiaiAnalyze({ rounds, onDone }: { rounds: RoundRef[]; onDone: (msg: string) => void }) {
  const [games, setGames] = useState<(RoundRef & { json: unknown })[] | null>(null);
  const [seat, setSeat] = useState(0);
  const [bots, setBots] = useState<MiaiBot[]>(['C']);
  const [starting, setStarting] = useState(false);
  const [prog, setProg] = useState<EngineProgress | null>(null);
  // 解析は画面を移っても続く。この半荘の解析なら、進み具合をここに出す
  const job = useMiaiJob();
  const mine = !!job && !!games?.length && job.roundIds.includes(games[0].id);
  const busy = starting || !!job?.running;
  const [err, setErr] = useState('');
  const toggle = (b: MiaiBot) => setBots((xs) => toggleBot(xs, b));
  useEffect(() => {
    let live = true;
    (async () => {
      const { supabase } = await import('../lib/supabase');
      const r = rounds.length ? await supabase.from('study_rounds').select('id, kyoku, honba, tenhou_json').in('id', rounds.map((x) => x.id)) : { data: [], error: null };
      if (!live) return;
      if (r.error) { setErr(errorText(r.error)); return; }
      const list = ((r.data ?? []) as (RoundRef & { tenhou_json: unknown })[]).filter((x) => x.tenhou_json)
        .sort((a, b) => a.kyoku - b.kyoku || a.honba - b.honba).map((x) => ({ id: x.id, kyoku: x.kyoku, honba: x.honba, json: x.tenhou_json }));
      setGames(list);
    })();
    return () => { live = false; };
  }, [rounds]);
  const names = useMemo(() => ((games?.[0]?.json as { name?: string[] } | undefined)?.name ?? []).map((n, i) => n || `${'東南西北'[i]}家`), [games]);
  const sanma = !!games?.length && isSanma(games[0].json);

  /** 選んだモデルで、局ごとに解析して付けていく（東1局A → 東1局B → 東2局A …。終わった局から振り返りで見られる） */
  async function run() {
    if (!games?.length || !bots.length) return;
    setStarting(true); setErr('');
    try {
      const eng = await loadEngine();
      const p = eng.startMiaiJob({ rounds: games, seat, bots, names, onProgress: setProg });
      setStarting(false);
      const j = await p;
      setProg(null);
      const fin = j.tasks.filter((t) => t.state === 'done');
      const bad = j.tasks.filter((t) => t.state === 'error');
      const roundsDone = new Set(fin.map((t) => t.roundId)).size;
      if (!fin.length) throw new Error(bad[0]?.error ?? '解析した結果を付けられる局がありませんでした');
      const types = [...new Set(fin.map((t) => aiName(localTypeName(t.bot))))];
      onDone(`${roundsDone}局に ${types.join('、')} の解析（${names[seat]}）を付けました（${backendName(j.backend ?? null)}${(j.engines ?? 0) > 1 ? `・${j.engines}つ同時` : ''}で${secs((j.finishedAt ?? Date.now()) - j.startedAt)}）${bad.length ? `。${bad.length}つは失敗しました（${bad[0].error}）` : ''}`);
    } catch (e) { setErr(errorText(e)); setProg(null); }
    setStarting(false);
  }

  if (!games) return <small className="quiet">牌譜を読んでいます…</small>;
  if (!games.length) return <small className="quiet">この半荘には、まだ天鳳形式の牌譜がありません。</small>;
  if (sanma) return <small className="quiet">三人麻雀の解析は、まだできません。</small>;
  return (
    <div className="stack miai-run">
      <small className="quiet">jandemyの中でMiaiに解析させます（試作）。選んだ人の打牌・鳴きを、局の最初から順に評価します。</small>
      <div className="row wrap">
        <select value={seat} disabled={busy} onChange={(e) => setSeat(Number(e.target.value))} aria-label="解析する人">
          {names.map((n, i) => <option key={i} value={i}>{n}</option>)}
        </select>
      </div>
      <div className="chips" role="group" aria-label="Miaiのモデル（複数選べます）">
        <small className="quiet">モデル（複数選べます）</small>
        {BOTS.map((b) => (
          <button type="button" key={b} className={`chip ${bots.includes(b) ? 'on' : ''}`} aria-pressed={bots.includes(b)} disabled={busy} onClick={() => toggle(b)}>{MIAI_BOTS[b].label}</button>
        ))}
      </div>
      <div className="row wrap">
        <button className={`primary${busy ? ' busy' : ''}`} disabled={busy || !bots.length} onClick={run}>
          {busy ? '解析中…' : bots.length > 1 ? `Miai ${bots.join('・')} で解析する` : bots.length ? 'Miaiで解析する' : 'モデルを選んでください'}
        </button>
      </div>
      {prog && prog.stage !== 'analyze' && <small>{progressText(prog)}</small>}
      {job && mine && <MiaiJobView job={job} />}
      {job?.running && !mine && <small className="quiet">ほかの半荘をMiaiで解析しています。終わってから始められます</small>}
      {err && <p className="bad small">{err}</p>}
      <MiaiCredit />
    </div>
  );
}

/** 選択肢の名前（打牌は牌、立直して打つなら「立直」と牌） */
function RowName({ k }: { k: string }) {
  const [kind, pai] = k.split(':');
  const t = pai ? mjaiTile(pai) : null;
  if (kind === 'dahai' && t) return <Tile t={t} />;
  if (kind === 'reach' && t) return <span className="whatif-reach">立直<Tile t={t} /></span>;
  const name: Record<string, string> = { hora: '和了', ankan: '暗槓', kakan: '加槓', ryukyoku: '九種九牌', none: '鳴かない', pon: 'ポン', chi: 'チー', daiminkan: '明槓' };
  return <span>{name[kind] ?? kind}</span>;
}

const pct = (p: number | null | undefined) => (p == null ? '―' : `${Math.round(p * 100)}%`);
const ptText = (v: number | null | undefined) => (v == null ? '―' : `${v >= 0 ? '+' : ''}${v.toFixed(2)}`);

/** かかった時間（ミリ秒）と一緒に返す */
async function timed<T>(run: () => Promise<T>): Promise<[T, number]> {
  const t0 = performance.now();
  const r = await run();
  return [r, performance.now() - t0];
}
/** 並べて比べられる数（スマホの幅に収まる分） */
const MAX_PATTERNS = 4;

/** もしも局面：手・河・鳴き・ドラ表示牌・点数などを変えて、Miai に解析し直す。元の局面と、変え方（パターン）ごとの結果を並べて比べる。変え方と結果はこの端末に残す */
export function WhatIfPanel({ tenhouJson, seat, discardIndex, names }: { tenhouJson: unknown; seat: number; discardIndex: number; names: string[] }) {
  const evs = useMemo(() => { try { return seatRoundEvents(tenhouJson, seat); } catch { return null; } }, [tenhouJson, seat]);
  const at = useMemo(() => (evs ? decisionAt(evs, seat, discardIndex) : -1), [evs, seat, discardIndex]);
  const [open, setOpen] = useState(false);
  const eastOnly = useMemo(() => eastOnlyOf([tenhouJson]), [tenhouJson]);
  const key = useMemo(() => (evs && at >= 0 ? whatIfKey(evs, seat, at, eastOnly) : null), [evs, seat, at, eastOnly]);
  const [saved] = useState(() => (key ? loadWhatIf(key) : null));
  const [patterns, setPatterns] = useState<Pattern[]>(saved?.patterns ?? [{ id: 1, edits: NO_EDITS, res: null }]);
  const [curId, setCurId] = useState(saved?.curId ?? 1);
  const [bot, setBot] = useState<MiaiBot>(saved?.bot ?? 'C');
  const [orig, setOrig] = useState<Eval | null>(saved?.orig ?? null);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState<EngineProgress | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => { if (key) saveWhatIf(key, { patterns, curId, bot, orig }); }, [key, patterns, curId, bot, orig]);

  async function evaluate(events: NonNullable<typeof evs>, b: MiaiBot): Promise<Eval> {
    const eng = await loadEngine();
    const [r, ms] = await timed(() => eng.evalAt(events, at, seat, b, eastOnly, names, setProg));
    const backend = await eng.engineBackend();
    setProg(null);
    return { rows: whatIfRows(r, b), ms, backend };
  }

  // 元の局面の評価：開いたとき・モデルを替えたときにする
  async function runOrig(b: MiaiBot) {
    if (!evs) return;
    setOrig(null); setPatterns((ps) => ps.map((x) => ({ ...x, res: null }))); setErr(''); setBusy(true);
    try { setOrig(await evaluate(evs, b)); } catch (e) { setErr(errorText(e)); setProg(null); }
    setBusy(false);
  }
  function toggle(isOpen: boolean) {
    setOpen(isOpen);
    if (isOpen && !orig && !busy) runOrig(bot);
  }
  function chooseBot(b: MiaiBot) {
    setBot(b);
    if (open) runOrig(b);
  }

  if (!evs || !key || isSanma(tenhouJson)) return null;
  const count = (x: Pattern) => countEdits(evs, at, x.edits);
  const no = (x: Pattern) => patterns.indexOf(x) + 1;
  const cur = patterns.find((x) => x.id === curId)!;
  // 変えたのにまだ解析していないパターンを、まとめて解析する
  const todo = patterns.filter((x) => !x.res && count(x) > 0);
  async function runPatterns() {
    if (!evs || !key) return;
    setBusy(true); setErr('');
    try {
      for (const x of todo) {
        const res = await evaluate(applyEdits(evs, seat, at, x.edits), bot);
        saveResult(key, bot, x, res); // 途中で別の局面へ移っていても残す
        setPatterns((ps) => ps.map((y) => (y.id === x.id ? { ...y, res } : y)));
      }
    } catch (e) { setErr(errorText(e)); setProg(null); }
    setBusy(false);
  }
  // 局面を変えたら、そのパターンの前の結果は消す（違う局面の数字を並べない）
  const change = (edits: WhatIfEdits) => { setPatterns(patterns.map((x) => (x.id === curId ? { ...x, edits, res: null } : x))); setErr(''); };
  // 新しいパターンは、いまのパターンの写しから始める（1か所だけ違うものを比べやすい）
  const add = () => { const id = Math.max(...patterns.map((x) => x.id)) + 1; setPatterns([...patterns, { ...cur, id }]); setCurId(id); };
  const remove = () => { const rest = patterns.filter((x) => x.id !== curId); setPatterns(rest); setCurId(rest[Math.min(no(cur), rest.length) - 1].id); };

  const tried = patterns.filter((x) => count(x) > 0).length;
  const runText = !todo.length ? (patterns.some((x) => x.res) ? '解析しました' : '局面を変えてください')
    : patterns.length === 1 ? 'この局面で解析' : `パターン${todo.map(no).join('・')}を解析`;
  const cols = [{ id: 0, name: '元の局面', res: orig }, ...patterns.map((x) => ({ id: x.id, name: patterns.length === 1 ? 'もしも' : `もしも${no(x)}`, res: x.res }))];
  const keys = [...new Set(cols.flatMap((c, i) => (c.res?.rows ?? []).slice(0, i ? 3 : 6)).map((r) => r.key))];
  return (
    <details className="card whatif" open={open} onToggle={(e) => toggle((e.target as HTMLDetailsElement).open)}>
      <summary><b>もしも局面</b> <small className="quiet">{!open && tried ? `保存したパターンが${tried}つあります` : '牌や点数を変えて解析し直す（試作）'}</small></summary>
      <div className="stack">
        <small className="quiet">{names[seat]}の手・4人の河・鳴いた面子・ドラ表示牌は、押すと替えられます。点数などは卓の真ん中を押してください。変えた内容と結果は、この端末に自動で残ります</small>
        <div className="chips" role="group" aria-label="もしものパターン">
          <small className="quiet">パターン</small>
          {patterns.map((x) => (
            <button type="button" key={x.id} className={`chip ${x.id === curId ? 'on' : ''}`} aria-pressed={x.id === curId} disabled={busy} onClick={() => setCurId(x.id)}>{no(x)}（変更{count(x)}）</button>
          ))}
          {patterns.length < MAX_PATTERNS && <button type="button" className="chip" disabled={busy} onClick={add}>写して追加</button>}
          {patterns.length > 1 && <button type="button" className="chip" disabled={busy} onClick={remove}>{no(cur)}を消す</button>}
        </div>
        {open && <WhatIfEditor key={curId} evs={evs} seat={seat} at={at} names={names} edits={cur.edits} onChange={change} disabled={busy} />}
        <div className="row wrap">
          <BotSelect bot={bot} setBot={chooseBot} disabled={busy} />
          <button className={`primary${busy ? ' busy' : ''}`} disabled={busy || !todo.length} onClick={runPatterns}>
            {busy ? '解析中…' : runText}
          </button>
        </div>
        {prog && <small>{progressText(prog)}</small>}
        {err && <p className="bad small">{err}</p>}
        {orig && (
          <table className="naga-table whatif-table">
            <thead><tr><th>選択</th>{cols.map((c) => <th key={c.id} className={c.id === curId ? 'cur' : ''}>{c.name}</th>)}</tr></thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k}>
                  <td><RowName k={k} /></td>
                  {cols.map((c) => {
                    const r = c.res?.rows.find((x) => x.key === k);
                    // いちばん選ぶ確率の高いものを目立たせる
                    return <td key={c.id}>{r ? <><b className={c.res!.rows[0] === r ? 'best' : ''}>{pct(r.p)}</b><small>{ptText(r.ev)}</small><small>{pct(r.win)}</small></> : c.res ? '―' : ''}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {orig && <small className="quiet">上から、選ぶ確率・期待値・和了率。期待値は順位点の pt（{MIAI_BOTS[bot].label}）。{backendName((cur.res ?? orig).backend)}で{secs((cur.res ?? orig).ms)}</small>}
        <MiaiCredit />
      </div>
    </details>
  );
}
