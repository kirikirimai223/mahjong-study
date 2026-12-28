import { lazy, Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorText, supabase, type StudySession } from '../lib/supabase';
import {
  combineRounds, copyText, createRound, downloadJson, firstRoundData, ROUND_LIST_COLS, roundOrder, tenhouUrl,
  type Game, type RoundListRow,
} from '../lib/data';
import { useConfirm } from '../lib/useConfirm';
import { useFlash } from '../components/ui';
import { importProtoRecords } from '../lib/importProto';
import { epsilonGame, loadSources, roundRows, saveImported, type ImportGame } from '../lib/importTenhou';
import { attachNagaToRounds, attachSummaryToRounds, type AttachStep } from '../lib/naga';
import { ImportDeck } from '../components/ImportDeck';
import { Dust, DUST_MS } from '../components/Dust';
import { FilmStrip, type FilmFrame, type FilmState } from '../components/FilmStrip';
import { DECK_STAGES, deckFail, deckGo, deckLog, deckStart, type DeckState } from '../lib/importDeck';
import { extractEpsilon } from '../lib/epsilon';
import { extractMiai, miaiTenhou } from '../lib/miai';
import { attachMiaiFile, MIAI_FILE_NO_PAIFU, readAnalysisFile } from '../lib/miaiFile';
import { driveConfigured, pickFromDrive, preloadDrive } from '../lib/drivePicker';
import { fmtDate } from './Sessions';
import { IconBack } from '../components/icons';

type Filter = 'all' | 'analyzed' | 'notyet' | 'talked';
const FILTERS: [Filter, string][] = [['all', 'すべて'], ['analyzed', '解析あり'], ['notyet', '未解析'], ['talked', 'コメントあり']];
const matches = (f: Filter, r: RoundListRow, reviewed: Set<string>, talked: Record<string, number>) =>
  f === 'all' || (f === 'analyzed' ? reviewed.has(r.id) : f === 'notyet' ? !reviewed.has(r.id) : !!talked[r.id]);

/** 局の状態の丸（Linear の状態アイコン風）：解析あり＝塗り、牌譜のみ＝半分、未出力＝空 */
function StatusDot({ r, reviewed }: { r: RoundListRow; reviewed: boolean }) {
  const st = reviewed ? 'done' : r.tenhou_json ? 'half' : 'todo';
  const label = reviewed ? '解析あり' : r.tenhou_json ? '牌譜のみ' : '未出力';
  return <span className={`sdot ${st}`} role="img" aria-label={label} title={label} />;
}

export function SessionDetail() {
  const { id } = useParams();
  const [s, setS] = useState<StudySession | null>(null);
  const [games, setGames] = useState<Game[]>([]);
  const [rounds, setRounds] = useState<RoundListRow[]>([]);
  const [err, setErr] = useState('');
  const flash = useFlash();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [reviewed, setReviewed] = useState<Set<string>>(new Set());
  const [talked, setTalked] = useState<Record<string, number>>({});
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async () => {
    const ses = await supabase.from('study_sessions').select('*').eq('id', id!).maybeSingle();
    if (ses.error) return setErr(errorText(ses.error));
    if (!ses.data) return setErr('この勉強会は見つかりませんでした');
    setS(ses.data as StudySession);
    const g = await supabase.from('study_games').select('*').eq('session_id', id!).order('created_at');
    if (g.error) return setErr(errorText(g.error));
    setGames(g.data as Game[]);
    const ids = (g.data as Game[]).map((x) => x.id);
    if (!ids.length) return setRounds([]);
    const r = await supabase.from('study_rounds').select(ROUND_LIST_COLS).in('game_id', ids);
    if (r.error) return setErr(errorText(r.error));
    setRounds(r.data as RoundListRow[]);
    const rids = (r.data as RoundListRow[]).map((x) => x.id);
    if (!rids.length) return setReviewed(new Set());
    const [rv, cm] = await Promise.all([
      supabase.from('study_ai_reviews').select('round_id').in('round_id', rids),
      supabase.from('study_comments').select('round_id').in('round_id', rids),
    ]);
    if (!rv.error) setReviewed(new Set((rv.data as { round_id: string }[]).map((x) => x.round_id)));
    if (!cm.error) {
      const t: Record<string, number> = {};
      for (const x of cm.data as { round_id: string }[]) t[x.round_id] = (t[x.round_id] ?? 0) + 1;
      setTalked(t);
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);


  return (
    <main>
      <p><Link to="/sessions" className="back-link"><IconBack />勉強会の一覧</Link></p>
      {err && <p className="bad">{err}</p>}
      {s && (
        <>
          <div className="row between">
            <h2>{fmtDate(s.held_on)} <span className="title-part">{s.title}</span></h2>
            <span className="row head-actions">
              {rounds.some((r) => r.tenhou_json) && <Link to={`/live/${s.id}`} className="btnlink live-link">当日モード</Link>}
              <button onClick={() => setEditing((v) => !v)}>{editing ? '閉じる' : '編集'}</button>
            </span>
          </div>
          {editing
            ? <EditSession session={s} gameIds={games.map((g) => g.id)} onSaved={() => { setEditing(false); load(); }} />
            : <>
              {s.participants.length > 0 && <p className="quiet">参加者：{s.participants.join('・')}</p>}
              {s.note && <p className="note">{s.note}</p>}
            </>}
          {games.length === 0 && <p className="quiet">まだ半荘がありません。「新しい半荘」から始めてください。</p>}
          {rounds.length > 0 && (
            <div className="lin-filters" role="tablist" aria-label="局の絞り込み">
              {FILTERS.map(([k, l]) => <button key={k} role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>)}
              <span className="num quiet">{rounds.filter((r) => matches(filter, r, reviewed, talked)).length}件</span>
            </div>
          )}
          {games.map((g, i) => (
            <GameCard key={g.id} game={g} index={i} rounds={rounds.filter((r) => r.game_id === g.id).sort(roundOrder)} filter={filter} reviewed={reviewed} talked={talked} onChanged={load} flash={flash} />
          ))}
          {adding
            ? <NewGame session={s} count={games.length} onCancel={() => setAdding(false)} />
            : <button className="primary wide" onClick={() => setAdding(true)}>新しい半荘</button>}
          {s && <ImportPaifu sessionId={s.id} onDone={(m) => { flash(m); load(); }} />}
          <details className="import">
            <summary>試作の記録を取り込む</summary>
            <p className="quiet small">試作の牌譜エディタで「記録」→「記録をすべて書き出す」で保存したファイルを選ぶと、その半荘と局をこの勉強会に入れます。</p>
            <input type="file" accept="application/json,.json" onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f || !s) return;
              try {
                const n = await importProtoRecords(s.id, f);
                flash(`半荘${n.games}つ・${n.rounds}局を取り込みました`);
                load();
              } catch (e2) { flash(errorText(e2)); }
            }} />
          </details>
        </>
      )}
    </main>
  );
}

function NewGame({ session, count, onCancel }: { session: StudySession; count: number; onCancel: () => void }) {
  const nav = useNavigate();
  const [name, setName] = useState(`半荘${count + 1}`);
  const [players, setPlayers] = useState<string[]>(() => [0, 1, 2, 3].map((i) => session.participants[i] ?? ''));
  const [aka, setAka] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    const rule = aka ? { disp: '般南喰赤', aka: 1 } : { disp: '般南喰', aka: 0 };
    const names = players.map((p, i) => p.trim() || ['東家', '南家', '西家', '北家'][i]);
    const g = await supabase.from('study_games').insert({ session_id: session.id, name: name.trim() || `半荘${count + 1}`, rule, player_names: names }).select('id').single();
    if (g.error) { setBusy(false); return setErr(errorText(g.error)); }
    try {
      const rid = await createRound(g.data.id, firstRoundData(names, rule));
      nav(`/rounds/${rid}`);
    } catch (e2) { setBusy(false); setErr(errorText(e2)); }
  }
  return (
    <form className="card stack" onSubmit={submit}>
      <label>半荘の名前<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="grid4">
        {['起家（東）', '南家', '西家', '北家'].map((lab, i) => (
          <label key={i}>{lab}<input value={players[i]} onChange={(e) => setPlayers((p) => p.map((x, j) => (j === i ? e.target.value : x)))} /></label>
        ))}
      </div>
      <label className="check"><input type="checkbox" checked={aka} onChange={(e) => setAka(e.target.checked)} />赤あり（各色の五に赤1枚）</label>
      <div className="row">
        <button className="primary" disabled={busy}>{busy ? '作成中…' : '作って東一局を入力'}</button>
        <button type="button" onClick={onCancel}>やめる</button>
      </div>
      {err && <p className="bad">{err}</p>}
    </form>
  );
}

function GameCard({ game, index, rounds, filter, reviewed, talked, onChanged, flash }: {
  game: Game; index: number; rounds: RoundListRow[]; filter: Filter; reviewed: Set<string>; talked: Record<string, number>; onChanged: () => void; flash: (m: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [more, setMore] = useState<string | null>(null);
  const shown = rounds.filter((r) => matches(filter, r, reviewed, talked));
  const nav = useNavigate();
  const { confirm, isArmed } = useConfirm();
  const [showOut, setShowOut] = useState(false);
  const out = showOut ? combineRounds(rounds, game.name) : null;
  const [showNaga, setShowNaga] = useState(false);
  const card = useRef<HTMLElement>(null);
  const [dying, setDying] = useState<{ w: number; h: number } | null>(null);

  async function delRound(r: RoundListRow) {
    if (!confirm(`r:${r.id}`)) return;
    const { error } = await supabase.from('study_rounds').delete().eq('id', r.id);
    if (error) return flash(errorText(error));
    onChanged();
  }
  async function delGame() {
    if (!confirm('game')) return;
    // 半荘のカードが砂のように崩れてから消す（動きを減らす設定ではすぐ消す）
    const el = card.current;
    if (el && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setDying({ w: el.offsetWidth, h: el.offsetHeight });
      await new Promise((ok) => window.setTimeout(ok, DUST_MS));
    }
    const del = await supabase.from('study_rounds').delete().eq('game_id', game.id);
    if (del.error) { setDying(null); return flash(errorText(del.error)); }
    const { error } = await supabase.from('study_games').delete().eq('id', game.id);
    if (error) { setDying(null); return flash(errorText(error)); }
    onChanged();
  }
  async function addRound(photo = false) {
    // 最後の局の続きはその局の「保存して次の局へ」から作る。ここは空の東一局を足す
    try {
      const rid = await createRound(game.id, firstRoundData(game.player_names, game.rule));
      nav(`/rounds/${rid}`, photo ? { state: { photo: true } } : undefined);
    } catch (e) { flash(errorText(e)); }
  }

  return (
    <section ref={card} className={`card stack game lin crumble${dying ? ' dying' : ''}`}>
      {dying && <Dust w={dying.w} h={dying.h} />}
      <div className="lin-group">
        <span className="sdot half" aria-hidden="true" />
        <h3>{game.name || `半荘${index + 1}`}</h3>
        <span className="num quiet">{rounds.length}</span>
        <small className="quiet grow">{game.player_names.join('・')}{game.rule.aka === 0 ? '・赤なし' : ''}</small>
        <button className="small-btn" onClick={() => setEditing((v) => !v)}>{editing ? '閉じる' : '編集'}</button>
      </div>
      {editing && <EditGame game={game} onSaved={() => { setEditing(false); onChanged(); }} />}
      {rounds.length === 0 && <p className="quiet small">局がありません</p>}
      {rounds.length > 0 && shown.length === 0 && <p className="quiet small">この絞り込みに当てはまる局はありません</p>}
      <ol className="rounds">
        {shown.map((r) => (
          <li key={r.id} className={more === r.id ? 'open' : ''}>
            <StatusDot r={r} reviewed={reviewed.has(r.id)} />
            <Link to={`/rounds/${r.id}`} className="rt">
              <b>{r.label}</b>
              <small>{r.summary}{r.tenhou_json ? (r.randomized_seats.length ? '・一部ランダムで補完' : '') : '・未出力'}{reviewed.has(r.id) ? '・解析あり' : ''}{talked[r.id] ? `・コメント${talked[r.id]}` : ''}</small>
            </Link>
            {talked[r.id] ? <span className="talk num" aria-hidden="true">{talked[r.id]}</span> : null}
            <div className="ra">
              {r.tenhou_json != null && <Link to={`/rounds/${r.id}/review`} className="btnlink">振り返り</Link>}
              <button className="more" aria-label={`${r.label}のほかの操作`} aria-expanded={more === r.id} onClick={() => setMore((m) => (m === r.id ? null : r.id))}>⋯</button>
            </div>
            {more === r.id && (
              <div className="ra-more">
                {r.tenhou_json != null && <button onClick={async () => flash((await copyText(tenhouUrl(r.tenhou_json))) ? `${r.label}のURLをコピーしました` : 'コピーできませんでした')}>URLをコピー</button>}
                <button className="danger" onClick={() => delRound(r)}>{isArmed(`r:${r.id}`) ? '本当に削除' : '削除'}</button>
              </div>
            )}
          </li>
        ))}
      </ol>
      <div className="row wrap">
        <button onClick={() => setShowOut((v) => !v)} disabled={!rounds.some((r) => r.tenhou_json)}>半荘をまとめて出力</button>
        <button onClick={() => addRound()}>空の局を足す</button>
        <button onClick={() => addRound(true)}>終局図の写真から局を足す</button>
        <button className="ai-glow" onClick={() => setShowNaga((v) => !v)} disabled={!rounds.length}>AI解析（NAGA・極雀・Miai・epsilon）を取り込む</button>
        <button className="danger" onClick={delGame}>{isArmed('game') ? '局ごと本当に削除' : '半荘を削除'}</button>
      </div>
      {showNaga && <NagaImport rounds={rounds} onDone={(m) => { flash(m); setShowNaga(false); onChanged(); }} />}
      {out && (
        <div className="out">
          <p>{out.count}局を1つの牌譜にまとめました。{out.missing.length > 0 && <small><br />天鳳形式になっていない局は入っていません：{out.missing.join('、')}</small>}</p>
          <div className="row wrap">
            <button onClick={async () => flash((await copyText(out.url)) ? '半荘のURLをコピーしました' : 'コピーできませんでした')}>URLをコピー</button>
            <button onClick={() => downloadJson(`${game.name || 'hanchan'}.json`, out.json)}>JSONを保存</button>
            <a href={out.url} target="_blank" rel="noopener">天鳳で開く</a>
          </div>
          <p className="quiet small">NAGAには1局ずつ貼るので、各局の「URL」を使ってください</p>
        </div>
      )}
    </section>
  );
}

function EditSession({ session, gameIds, onSaved }: { session: StudySession; gameIds: string[]; onSaved: () => void }) {
  const nav = useNavigate();
  const { confirm, isArmed } = useConfirm();
  const [heldOn, setHeldOn] = useState(session.held_on);
  const [title, setTitle] = useState(session.title);
  const [people, setPeople] = useState(session.participants.join('、'));
  const [note, setNote] = useState(session.note);
  const [err, setErr] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const participants = people.split(/[、,\s]+/).map((x) => x.trim()).filter(Boolean);
    const { error } = await supabase.from('study_sessions').update({ held_on: heldOn, title: title.trim(), participants, note }).eq('id', session.id);
    if (error) return setErr(errorText(error));
    onSaved();
  }
  async function remove() {
    if (!confirm('del')) return;
    // 半荘を消すと局は宙に浮くので、局→半荘→勉強会の順に消す
    if (gameIds.length) {
      const r = await supabase.from('study_rounds').delete().in('game_id', gameIds);
      if (r.error) return setErr(errorText(r.error));
      const g = await supabase.from('study_games').delete().in('id', gameIds);
      if (g.error) return setErr(errorText(g.error));
    }
    const { error } = await supabase.from('study_sessions').delete().eq('id', session.id);
    if (error) return setErr(errorText(error));
    nav('/sessions');
  }
  return (
    <form className="card stack" onSubmit={submit}>
      <label>開催日<input type="date" required value={heldOn} onChange={(e) => setHeldOn(e.target.value)} /></label>
      <label>テーマ<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>参加者（「、」かスペースで区切る）<input value={people} onChange={(e) => setPeople(e.target.value)} /></label>
      <label>メモ<textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></label>
      <div className="row between">
        <button className="primary">保存</button>
        <button type="button" className="danger" onClick={remove}>{isArmed('del') ? '半荘・局ごと本当に削除' : 'この勉強会を削除'}</button>
      </div>
      {err && <p className="bad">{err}</p>}
    </form>
  );
}

function EditGame({ game, onSaved }: { game: Game; onSaved: () => void }) {
  const [name, setName] = useState(game.name);
  const [players, setPlayers] = useState<string[]>(() => [0, 1, 2, 3].map((i) => game.player_names[i] ?? ''));
  const [err, setErr] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    const player_names = players.map((p, i) => p.trim() || ['東家', '南家', '西家', '北家'][i]);
    const { error } = await supabase.from('study_games').update({ name: name.trim(), player_names }).eq('id', game.id);
    if (error) return setErr(errorText(error));
    onSaved();
  }
  return (
    <form className="stack" onSubmit={submit}>
      <label>半荘の名前<input value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="grid4">
        {['起家（東）', '南家', '西家', '北家'].map((lab, i) => (
          <label key={i}>{lab}<input value={players[i]} onChange={(e) => setPlayers((p) => p.map((x, j) => (j === i ? e.target.value : x)))} /></label>
        ))}
      </div>
      <p className="quiet small">名前の変更は、これから作る局に使われます。入力済みの局の名前は、その局の「局の設定」で変えてください。</p>
      <button className="primary">保存</button>
      {err && <p className="bad">{err}</p>}
    </form>
  );
}

/** 既にある牌譜（天鳳牌譜エディタのURL・JSON、NAGAのレポート、天鳳の対局URL）を取り込む */
function ImportPaifu({ sessionId, onDone }: { sessionId: string; onDone: (msg: string) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [film, setFilm] = useState<FilmState | null>(null);
  async function run(file?: File) {
    setBusy(true); setErr('');
    setFilm({ phase: 'read', frames: [], msg: '牌譜を読んでいます' });
    let frames: FilmFrame[] = [];
    try {
      const games: ImportGame[] = file ? [await fileGame(file)] : await loadSources(text);
      if (!games.length) throw new Error('取り込む牌譜がありません');
      // 読めた局をフィルムのコマにして並べてから書き込む
      try {
        frames = games.flatMap((g) => roundRows(g).map(({ row }) => ({ label: row.label, summary: row.summary, tone: (row.editor.result as { kind: string }).kind === 'agari' ? 'win' as const : 'draw' as const })));
      } catch { frames = []; }
      setFilm({ phase: 'write', frames, msg: `${frames.length || ''}局を書き込んでいます` });
      const n = await saveImported(sessionId, games);
      if (!file) setText('');
      setFilm({ phase: 'done', frames, msg: `${n.rounds + n.reused}局を取り込みました` });
      await new Promise((ok) => window.setTimeout(ok, 1100));
      setFilm(null);
      onDone([
        n.games ? `半荘${n.games}つ・${n.rounds}局を取り込みました` : '',
        n.reused ? `${n.reused}局はもうこの勉強会にあったので、牌譜はそのまま` : '',
        n.naga ? `AIの解析結果を${n.naga}局に付けました` : '',
      ].filter(Boolean).join('。'));
    } catch (e) { setErr(errorText(e)); setFilm(frames.length ? { phase: 'error', frames, msg: '取り込めませんでした' } : null); }
    setBusy(false);
  }
  return (
    <details className="import" open>
      <summary>既にある牌譜を取り込む（NAGA・極雀・Miai・epsilonの解析なら結果も一緒に）</summary>
      <p className="quiet small">次のどれかを貼ってください（1行に1つ、何行でも）。天鳳牌譜エディタの局は、同じ4人なら1つの半荘にまとめます。</p>
      <ul className="quiet small">
        <li>天鳳牌譜エディタのURL（https://tenhou.net/6/#json=…）や、そのJSON</li>
        <li>NAGAの解析レポートのURL、極雀・Miaiの解析結果のURL（https://gokujan.com/review/…、https://riichi.miai.moe/r/…）、epsilonの共有リンク（…/?share=…）やGoogleドライブに置いた結果ファイルのリンク（「リンクを知っている全員」に共有したもの）。牌譜と解析結果をまとめて取り込みます。同じ牌譜がもうあれば、解析結果だけ付けます</li>
        <li>天鳳の対局のURL（https://tenhou.net/0/?log=…）</li>
      </ul>
      <textarea rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="https://tenhou.net/6/#json=… など" />
      <button className="primary" disabled={busy || !text.trim()} onClick={() => run()}>{busy ? '取り込んでいます…' : '取り込む'}</button>
      <EpsilonFile disabled={busy} onFile={run} />
      {film && <FilmStrip film={film} />}
      {err && <p className="bad small">{err}</p>}
    </details>
  );
}

/** 半荘の局に、NAGAのレポート（半荘まるごと・1局ずつのどちらでも）の結果を付ける */
export function NagaImport({ rounds, onDone }: { rounds: { id: string; kyoku: number; honba: number }[]; onDone: (msg: string) => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [deck, setDeck] = useState<DeckState | null>(null);
  const [local, setLocal] = useState(false);
  const [pxr, setPxr] = useState(false);
  async function run(file?: File) {
    setBusy(true);
    let d = deckStart(file ? `${file.name} を読んでいます` : '結果を読んでいます');
    const show = (next: DeckState) => { d = next; setDeck(next); };
    show(d);
    // 段階カードの動き：load → match → write（write は1局ずつ進む）
    const onStep = (s: AttachStep) => {
      const stage = s.stage === 'load' ? 0 : s.stage === 'match' ? 1 : 2;
      const p = s.total ? (s.done ?? 0) / s.total : null;
      show(stage > d.stage ? deckGo(d, stage, s.msg, p) : deckLog(d, s.msg, p));
    };
    try {
      let n: Awaited<ReturnType<typeof attachNagaToRounds>>;
      if (file) {
        const a = await readAnalysisFile(file);
        if (a.kind === 'epsilon') n = await attachSummaryToRounds('other', extractEpsilon(a.doc), `epsilon:${a.doc.resultId}`, rounds, onStep);
        else if (a.kind === 'miai') n = await attachSummaryToRounds('other', extractMiai(a.res), miaiUrl(a.res.id), rounds, onStep);
        else n = await attachMiaiFile(a.file, rounds, onStep);
      } else n = await attachNagaToRounds(url.trim(), rounds, onStep);
      if (!n.attached) {
        throw new Error(n.misfit.length
          ? `この半荘の牌譜と、解析の打牌が合いません（${n.misfit.join('・')}）。別の対局の解析ではないか確かめてください`
          : `この半荘に、レポートの局（${n.unmatched.join('・')}）と同じ局がありません`);
      }
      if (!file) setUrl('');
      show(deckGo(d, DECK_STAGES.length, '振り返りで見られます', 1));
      const msg = `${n.attached}局に解析結果（${n.types.join('・')}）を付けました${n.unmatched.length ? `。合う局が無かった局：${n.unmatched.join('・')}` : ''}${n.misfit.length ? `。牌譜と打牌が合わず付けなかった局：${n.misfit.join('・')}` : ''}`;
      // 段階カードが閉じるのを見てから知らせる
      window.setTimeout(() => onDone(msg), 1100);
    } catch (e) { show(deckFail(d, errorText(e))); }
    setBusy(false);
  }
  return (
    <div className="stack naga-import">
      <small className="quiet">NAGAのレポート、極雀・Miaiの解析結果のURL、epsilonの共有リンク・Googleドライブに置いた結果ファイルのリンクを貼ってください。局と本場が同じ局に、それぞれの結果を付けます。</small>
      <div className="row">
        <input className="grow" type="url" placeholder="NAGA・極雀・Miai・epsilonの解析結果のURL" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className={`primary ai-glow${busy ? ' busy' : ''}`} disabled={busy || !url.trim()} onClick={() => run()}>{busy ? '読み込み中…' : deck?.error ? 'やり直す' : '取り込む'}</button>
      </div>
      <EpsilonFile disabled={busy} onFile={run} />
      {deck && <ImportDeck deck={deck} />}
      <details className="miai-local" onToggle={(e) => setLocal((e.target as HTMLDetailsElement).open)}>
        <summary className="small"><b>jandemyの中でMiaiに解析させる</b> <small className="quiet">（試作）</small></summary>
        {local && (
          <Suspense fallback={<small className="quiet">読み込んでいます…</small>}>
            <MiaiAnalyze rounds={rounds} onDone={onDone} />
          </Suspense>
        )}
      </details>
      {PXR_READY && <details className="miai-local pxr-local" onToggle={(e) => setPxr((e.target as HTMLDetailsElement).open)}>
        <summary className="small"><b>jandemyの中でpxrに解析させる</b> <small className="quiet">（試作）</small></summary>
        {pxr && (
          <Suspense fallback={<small className="quiet">読み込んでいます…</small>}>
            <PxrAnalyze rounds={rounds} onDone={onDone} />
          </Suspense>
        )}
      </details>}
    </div>
  );
}

// Miai を端末の中で動かす画面。エンジンが大きいので、開いたときに読み込む
const MiaiAnalyze = lazy(() => import('../components/MiaiRun').then((m) => ({ default: m.MiaiAnalyze })));
// pxr のモデルはリポジトリに無いので、置き場所を設定するまで本番・プレビューでは欄を出さない（手元の開発では public/pxr/models/ を使う）
const PXR_READY = import.meta.env.DEV || !!import.meta.env.VITE_PXR_MODEL_URL;
const PxrAnalyze = lazy(() => import('../components/PxrRun').then((m) => ({ default: m.PxrAnalyze })));

const miaiUrl = (id: string) => (/^[0-9a-z]{8,40}$/i.test(id) ? `https://riichi.miai.moe/r/${id}` : '');

/** 選んだ解析結果のファイルを、取り込む半荘にする（牌譜の入っていない Miai の書き出しは、ここでは取り込めない） */
async function fileGame(file: File): Promise<ImportGame> {
  const a = await readAnalysisFile(file);
  if (a.kind === 'epsilon') return epsilonGame(a.doc, '');
  if (a.kind === 'miai') return { name: 'Miaiで解析した牌譜', json: miaiTenhou(a.res.review), naga: extractMiai(a.res), reportUrl: miaiUrl(a.res.id) || `miai:${a.res.id}`, engine: 'other' };
  throw new Error(MIAI_FILE_NO_PAIFU);
}

/** 解析結果のファイル（epsilonの結果、Miaiから書き出したJSON）を選ぶ（自分のPCで動かしたepsilonの結果は、共有リンクがここから読めないため）。
 *  ボタンを押すと「ファイルから選ぶ」「Googleドライブから選ぶ」のメニューが出る */
// メニューは Base UI。最初の読み込みを軽くするため別ファイルで後から読む
const FilePickMenu = lazy(() => import('../components/FilePickMenu'));

function EpsilonFile({ disabled, onFile }: { disabled: boolean; onFile: (f: File) => void }) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const drive = driveConfigured();
  useEffect(() => { preloadDrive().catch(() => {}); }, []);
  function fromFile() { setErr(''); input.current?.click(); }
  async function fromDrive() {
    setErr(''); setBusy(true);
    try {
      const f = await pickFromDrive();
      if (f) onFile(f);
    } catch (e) { setErr(errorText(e)); }
    setBusy(false);
  }
  const label = busy ? '開いています…' : 'ファイルを選ぶ';
  return (
    <div className="quiet small epsilon-file">
      <span>ファイルから（epsilonの結果 .epsilon-reviewer.json.gz、Miaiから書き出したJSON）：</span>
      <input ref={input} hidden type="file" accept=".gz,.json,application/gzip,application/json" disabled={disabled} onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) onFile(f);
      }} />
      <span className="pick-wrap">
        {drive ? (
          <Suspense fallback={<button type="button" className="pick-btn" disabled>{label}<span aria-hidden> ▾</span></button>}>
            <FilePickMenu label={label} disabled={disabled || busy} onFile={fromFile} onDrive={fromDrive} />
          </Suspense>
        ) : (
          <button type="button" className="pick-btn" disabled={disabled || busy} onClick={fromFile}>{label}</button>
        )}
      </span>
      {!drive && <span className="drive-hint">Googleドライブにあるときは、ファイルの共有を「リンクを知っている全員」にして、そのリンクを上の欄に貼っても取り込めます</span>}
      {err && <span className="bad">{err}</span>}
    </div>
  );
}
