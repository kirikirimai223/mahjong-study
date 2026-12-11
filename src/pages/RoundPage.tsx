import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { mountEditor, type EditorApi, type EditorData } from '../editor/main';
import { errorText, supabase } from '../lib/supabase';
import { copyText, createRound, roundLabelOf, tenhouUrl, type RoundRow } from '../lib/data';
import { Reviews } from './Reviews';
import { EdgeGlow, type GlowMode } from '../components/EdgeGlow';
import { SavePill } from '../components/SavePill';
import { PhotoImport } from '../components/PhotoImport';

type SaveState = 'saved' | 'dirty' | 'saving' | 'error';
const AUTOSAVE_MS = 2500;

export function RoundPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<EditorApi | null>(null);
  const [round, setRound] = useState<RoundRow | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [save, setSave] = useState<SaveState>('saved');
  const [busy, setBusy] = useState(false);
  const [liveLabel, setLiveLabel] = useState('');
  const [showReviews, setShowReviews] = useState(false);
  const [edReady, setEdReady] = useState(0); // エディタを載せ終えたら増やす（写真の画面に今の局を渡すため）
  // 終局図の写真から入力（半荘の画面の「写真から局を作る」から来たときは開いておく）
  const [showPhoto, setShowPhoto] = useState(() => !!(loc.state as { photo?: boolean } | null)?.photo);
  /** 写真のとおりに入れたとき、まだエディタに入っていない副露 */
  const [photoTodo, setPhotoTodo] = useState<{ seat: number; text: string }[] | null>(null);
  const [glow, setGlow] = useState<GlowMode>('off');
  const glowTimer = useRef<number | undefined>(undefined);
  const [dirtySince, setDirtySince] = useState(0);
  const [justSaved, setJustSaved] = useState(false);
  const savedTimer = useRef<number | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const writing = useRef<Promise<void> | null>(null);

  // 局を読み込む
  useEffect(() => {
    let cancelled = false;
    setRound(null); setErr(''); setLiveLabel('');
    supabase.from('study_rounds').select('*').eq('id', id!).maybeSingle().then(async ({ data, error }) => {
      if (cancelled) return;
      if (error) return setErr(errorText(error));
      if (!data) return setErr('この局は見つかりませんでした');
      setRound(data as RoundRow);
      if (data.game_id) {
        const g = await supabase.from('study_games').select('session_id').eq('id', data.game_id).maybeSingle();
        if (!cancelled) setSessionId(g.data?.session_id ?? null);
      }
    });
    return () => { cancelled = true; };
  }, [id]);

  /** 保存（withJson：天鳳形式も組んで保存する。自動保存では「出力」を押した結果だけ使う） */
  async function persist(withJson: boolean) {
    const ed = api.current;
    if (!ed || !id) return;
    window.clearTimeout(timer.current);
    if (writing.current) await writing.current; // 1つの局への書き込みは1つずつ
    const s = ed.summary();
    const built = withJson ? ed.buildJson() : ed.outputJson();
    const row = {
      editor: ed.getData(), kyoku: s.kyoku, honba: s.honba, label: s.label, summary: s.summary,
      tenhou_json: built && 'json' in built && built.json ? built.json : null,
      randomized_seats: built && 'json' in built && built.json ? built.randomizedSeats : [],
    };
    setSave('saving');
    const p = (async () => {
      const { error } = await supabase.from('study_rounds').update(row).eq('id', id);
      if (error) { setSave('error'); throw error; }
      setSave('saved');
      // 保存できたら、ピルに少しだけ「保存しました」を出す
      setJustSaved(true);
      window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setJustSaved(false), 1400);
    })();
    writing.current = p.catch(() => {});
    await p;
    return built;
  }

  // エディタを載せる（局が変わったら作り直す）
  useEffect(() => {
    if (!round || !host.current) return;
    const ed = mountEditor(host.current, {
      initial: round.editor,
      onChange: () => {
        setSave('dirty');
        setDirtySince(performance.now());
        setJustSaved(false);
        setLiveLabel(api.current?.summary().label ?? '');
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => { persist(false).catch(() => {}); }, AUTOSAVE_MS);
      },
      onOutput: () => { persist(false).catch(() => {}); },
    });
    api.current = ed;
    setEdReady((n) => n + 1);
    const msg = (loc.state as { flash?: string } | null)?.flash;
    if (msg) ed.flash(msg);
    return () => { window.clearTimeout(timer.current); ed.destroy(); api.current = null; };
  }, [round]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 保存できたら画面のふちを光らせて、少ししたら消す */
  function glowDone() {
    setGlow('done');
    window.clearTimeout(glowTimer.current);
    glowTimer.current = window.setTimeout(() => setGlow('off'), 1500);
  }
  useEffect(() => () => { window.clearTimeout(glowTimer.current); window.clearTimeout(savedTimer.current); }, []);

  // 保存していない変更があるときは、閉じる前に知らせる
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (save === 'dirty' || save === 'saving') e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [save]);

  async function saveNow() {
    setBusy(true);
    window.clearTimeout(glowTimer.current);
    setGlow('warm');
    try {
      const built = await persist(true);
      glowDone();
      api.current?.flash(built && 'json' in built && built.json ? '保存しました（天鳳形式も更新）' : `保存しました。天鳳形式はまだです（${(built as { error?: string } | null)?.error ?? "未入力"}）`);
    } catch (e) { setGlow('off'); api.current?.flash(`保存できませんでした：${errorText(e)}`); }
    setBusy(false);
  }

  /** 天鳳形式に組んで保存し、そのURLをコピー。組めなければ理由を返す */
  async function copyNagaUrl(): Promise<string | null> {
    try {
      const built = await persist(true);
      if (!built || !('json' in built) || !built.json) return `まだ天鳳形式に組めません（${(built as { error?: string } | null)?.error ?? '未入力'}）`;
      return (await copyText(tenhouUrl(built.json))) ? null : 'コピーできませんでした';
    } catch (e) { return `保存できませんでした：${errorText(e)}`; }
  }

  async function goNext() {
    const ed = api.current;
    if (!ed || !round?.game_id) return;
    const nx = ed.nextData();
    if (nx.error || !nx.data) return ed.flash(nx.error ?? '次の局を作れませんでした');
    setBusy(true);
    window.clearTimeout(glowTimer.current);
    setGlow('warm');
    try {
      await persist(true);
      if (nx.finished) { glowDone(); ed.flash('南四局が終わったので、半荘はここまでです'); setBusy(false); return; }
      const rid = await createRound(round.game_id, nx.data as EditorData);
      glowDone();
      nav(`/rounds/${rid}`, { state: { flash: nx.ambiguous ? `${nx.label}を始めます（収支がすべて0なので親流れにしました。全員聴牌なら局を戻してください）` : `${nx.label}を始めます` } });
    } catch (e) { setGlow('off'); ed.flash(`次の局を作れませんでした：${errorText(e)}`); }
    setBusy(false);
  }

  /** 写真から作った局のデータをエディタに入れ、天鳳形式も組んで保存する */
  async function applyPhoto(data: EditorData, randomHands: number[], pending?: { seat: number; text: string }[]) {
    const ed = api.current;
    if (!ed) return;
    ed.setData(data);
    setShowPhoto(false);
    setSave('dirty');
    if (pending) {
      setPhotoTodo(pending.length ? pending : null);
      await persist(false);
      const hands = randomHands.length ? `。写っていない手牌（${randomHands.map((s) => data.names[s]).join('・')}）はランダムで補いました` : '';
      ed.flash(`写真のとおりに入れました${hands}${pending.length ? '。上の一覧の副露を入れてください' : ''}`);
      glowDone();
      return;
    }
    setPhotoTodo(null);
    const built = await persist(true);
    const ok = !!(built && 'json' in built && built.json);
    const hands = randomHands.length ? `。写っていない手牌（${randomHands.map((s) => data.names[s]).join('・')}）はランダムで補いました` : '';
    ed.flash(ok ? `写真から局を作りました${hands}。点数・収支は「結果」で入れてください` : `写真から局を作りました。天鳳形式はまだです（${(built as { error?: string } | null)?.error ?? '未入力'}）`);
    glowDone();
  }

  const back = sessionId ? `/sessions/${sessionId}` : '/';
  const label = liveLabel || (round ? roundLabelOf(round.kyoku, round.honba) : '');

  return (
    <div className="round-page">
      <div className="roundbar">
        <div className="rb-top">
          <Link to={back} className="rb-back" aria-label="戻る" onClick={(e) => { if (save !== 'saved') { e.preventDefault(); persist(false).then(() => nav(back), () => nav(back)); } }}>
            <svg width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 1 1 7l6 6" /></svg>戻る
          </Link>
          <b className="rb-label">{label}</b>
          <SavePill state={save === 'saved' && justSaved ? 'done' : save} since={dirtySince} wait={AUTOSAVE_MS} />
        </div>
        <div className="rb-acts">
        <Link to={`/rounds/${id}/review`} className="btnlink" onClick={(e) => { if (save !== 'saved') { e.preventDefault(); persist(false).then(() => nav(`/rounds/${id}/review`), () => nav(`/rounds/${id}/review`)); } }}>振り返り</Link>
        <button onClick={() => setShowPhoto((v) => !v)} className={showPhoto ? 'on' : ''} disabled={!round}>写真</button>
        <button onClick={() => setShowReviews((v) => !v)} className={`ai-glow${showReviews ? ' on' : ''}`} disabled={!round}>解析</button>
        <button onClick={saveNow} disabled={busy || !round}>保存</button>
        <button className="primary" onClick={goNext} disabled={busy || !round?.game_id}>次の局へ</button>
        </div>
      </div>
      {err && <main><p className="bad">{err}</p></main>}
      {showPhoto && round && edReady > 0 && api.current && (
        <div className="round-extra">
          <PhotoImport base={api.current.getData()} onClose={() => setShowPhoto(false)} onApply={applyPhoto} />
        </div>
      )}
      {photoTodo && !showPhoto && (
        <div className="round-extra">
          <section className="card stack photo-todo">
            <div className="row between"><b>写真の副露（まだ入っていません）</b><button className="small-btn" onClick={() => setPhotoTodo(null)}>閉じる</button></div>
            <ul>{photoTodo.map((p, i) => <li key={i}><b>{api.current?.getData().names[p.seat] ?? ''}</b> {p.text}</li>)}</ul>
            <p className="quiet small">鳴いた家の手牌をタップ →「副露」→ 鳴かれた牌が相手の河にあればその牌をタップ、無ければ「鳴かれて河から消えた牌を鳴いた」で出した家を選んでパレットから牌を選ぶ → 使う牌をパレットで選ぶ → 鳴いた後に切った牌を鳴いた家の河からタップ → 確定。副露が2つ以上あるときは、先に鳴いたものから入れると、鳴かれた牌が正しい位置に入ります。</p>
          </section>
        </div>
      )}
      {showReviews && round && <div className="round-extra"><Reviews roundId={round.id} kyoku={round.kyoku} honba={round.honba} copyUrl={copyNagaUrl} /></div>}
      <EdgeGlow mode={glow} />
      <div ref={host} />
    </div>
  );
}
