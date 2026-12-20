import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { mountEditor, type EditorApi, type EditorData } from '../editor/main';
import { errorText, supabase } from '../lib/supabase';
import { copyText, createRound, findRound, roundLabelOf, tenhouUrl, type RoundRow } from '../lib/data';
import { createSaver, type SaverState } from '../lib/roundSaver';
import { Reviews } from './Reviews';
import { EdgeGlow, type GlowMode } from '../components/EdgeGlow';
import { SavePill } from '../components/SavePill';
import { PhotoImport } from '../components/PhotoImport';

const AUTOSAVE_MS = 2500;
const RETRY_MS = 10000; // 保存に失敗したあと、やり直すまでの時間
type Built = ReturnType<EditorApi['buildJson']> | ReturnType<EditorApi['outputJson']>;
/** 画面を離れたあとも続いている保存。同じ局を開き直すときは、終わるのを待ってから読み込む */
const leaving = new Map<string, Promise<void>>();
/** 画面を離れるときの保存に失敗した入力。同じ局を開き直したときに戻す */
const unsaved = new Map<string, EditorData>();

export function RoundPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const loc = useLocation();
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<EditorApi | null>(null);
  const [round, setRound] = useState<RoundRow | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [save, setSave] = useState<SaverState>('saved');
  const [busy, setBusy] = useState(false);
  const [liveLabel, setLiveLabel] = useState('');
  const [showReviews, setShowReviews] = useState(false);
  const [edReady, setEdReady] = useState(0); // エディタを載せ終えたら増やす（写真の画面に今の局を渡すため）
  // 終局図の写真から入力（半荘の画面の「写真から局を作る」から来たときは開いておく）
  const [showPhoto, setShowPhoto] = useState(() => !!(loc.state as { photo?: boolean } | null)?.photo);
  /** 写真のとおりに入れたとき、まだエディタに入っていない副露 */
  const [photoTodo, setPhotoTodo] = useState<{ seat: number; text: string }[] | null>(null);
  const beforePhoto = useRef(''); // 写真を入れる前の局（「戻す」でここまで戻ったら、写真の案内を消す）
  const [glow, setGlow] = useState<GlowMode>('off');
  const glowTimer = useRef<number | undefined>(undefined);
  const [dirtySince, setDirtySince] = useState(0);
  const [justSaved, setJustSaved] = useState(false);
  const savedTimer = useRef<number | undefined>(undefined);
  const timer = useRef<number | undefined>(undefined);
  const saver = useRef<ReturnType<typeof createSaver<Built>> | null>(null);
  const moving = useRef(false); // 「次の局へ」や「戻る」の処理中（二度押しを受け付けない）

  // 局を読み込む
  useEffect(() => {
    let cancelled = false;
    setRound(null); setErr(''); setLiveLabel('');
    (async () => {
      await leaving.get(id!);
      const { data, error } = await supabase.from('study_rounds').select('*').eq('id', id!).maybeSingle();
      if (cancelled) return;
      if (error) return setErr(errorText(error));
      if (!data) return setErr('この局は見つかりませんでした');
      setRound(data as RoundRow);
      if (data.game_id) {
        const g = await supabase.from('study_games').select('session_id').eq('id', data.game_id).maybeSingle();
        if (!cancelled) setSessionId(g.data?.session_id ?? null);
      }
    })();
    return () => { cancelled = true; };
  }, [id]);

  /** 保存（withJson：天鳳形式も組んで保存する） */
  async function persist(withJson: boolean) {
    if (!saver.current) return;
    window.clearTimeout(timer.current);
    api.current?.flush();
    window.clearTimeout(timer.current); // flush で入力が変わると、また自動保存の予約が入るため
    return saver.current.save(withJson);
  }

  // エディタを載せる（局が変わったら作り直す）
  useEffect(() => {
    if (!round || !host.current) return;
    const rid = round.id;
    const kept = unsaved.get(rid);
    unsaved.delete(rid);
    let failed = false; // 最後の保存に失敗した
    let gone = false; // 画面を離れた
    let hasJson = !!round.tenhou_json; // 一度天鳳形式にした局は、直したあとの自動保存でも組み直す（消したままにしない）
    const sv = createSaver<Built>(async (withJson) => {
      const s = ed.summary();
      const built = withJson || hasJson ? ed.buildJson() : ed.outputJson();
      const json = built?.json ?? null;
      const { error } = await supabase.from('study_rounds').update({
        editor: ed.getData(), kyoku: s.kyoku, honba: s.honba, label: s.label, summary: s.summary,
        tenhou_json: json, randomized_seats: json ? built?.randomizedSeats ?? [] : [],
      }).eq('id', rid);
      if (error) throw error;
      if (json) hasJson = true;
      return built;
    }, (st) => {
      setSave(st);
      failed = st === 'error';
      if (failed && !gone) {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(retry, RETRY_MS);
      }
      if (st !== 'saved') return;
      // 保存できたら、ピルに少しだけ「保存しました」を出す
      setJustSaved(true);
      window.clearTimeout(savedTimer.current);
      savedTimer.current = window.setTimeout(() => setJustSaved(false), 1400);
    });
    /** 保存に失敗したままなら、もう一度保存する（時間をおいたとき・電波が戻ったとき・画面に戻ったとき） */
    const retry = () => { if (failed && !gone) persist(false).catch(() => {}); };
    const ed = mountEditor(host.current, {
      initial: kept ?? round.editor,
      onChange: (d) => {
        sv.touch();
        if (beforePhoto.current && JSON.stringify(d) === beforePhoto.current) { beforePhoto.current = ''; setPhotoTodo(null); }
        setDirtySince(performance.now());
        setJustSaved(false);
        setLiveLabel(api.current?.summary().label ?? '');
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => { persist(false).catch(() => {}); }, AUTOSAVE_MS);
      },
      onOutput: () => { persist(false).catch(() => {}); },
      json: round.tenhou_json,
    });
    api.current = ed;
    saver.current = sv;
    setSave('saved');
    setEdReady((n) => n + 1);
    const msg = (loc.state as { flash?: string } | null)?.flash;
    if (kept) {
      sv.touch();
      persist(false).catch(() => {});
      ed.flash('前に保存できなかった入力を戻しました');
    } else if (msg) ed.flash(msg);
    // アプリを閉じる・切り替えるとき（iPhone では閉じる前の確認が出ない）は、待たずに保存する
    const hide = () => {
      if (document.visibilityState !== 'hidden') return retry();
      ed.flush();
      if (sv.dirty()) persist(false).catch(() => {});
    };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('online', retry);
    return () => {
      gone = true;
      document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('online', retry);
      // 戻るスワイプや下のメニューなど、どの離れ方でも残りを保存する
      ed.flush();
      window.clearTimeout(timer.current);
      if (sv.dirty()) {
        const p = sv.save(false).then(() => {}, () => { unsaved.set(rid, ed.getData()); }).finally(() => { if (leaving.get(rid) === p) leaving.delete(rid); });
        leaving.set(rid, p);
      }
      ed.destroy(); api.current = null; saver.current = null;
    };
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
    const warn = (e: BeforeUnloadEvent) => { if (saver.current?.dirty()) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);

  /** 保存してから別の画面へ。保存できなければ、この画面に残る */
  async function leave(to: string) {
    if (moving.current) return;
    moving.current = true;
    try { await persist(false); nav(to); } catch (e) { api.current?.flash(`保存できなかったので、画面を移りませんでした：${errorText(e)}`); }
    moving.current = false;
  }
  const onLeave = (to: string) => (e: React.MouseEvent) => {
    api.current?.flush();
    if (!saver.current?.dirty()) return;
    e.preventDefault();
    void leave(to);
  };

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
    if (!ed || !round?.game_id || moving.current) return;
    ed.flush();
    const nx = ed.nextData();
    if (nx.error || !nx.data) return ed.flash(nx.error ?? '次の局を作れませんでした');
    moving.current = true;
    setBusy(true);
    window.clearTimeout(glowTimer.current);
    setGlow('warm');
    try {
      await persist(true);
      if (nx.finished) { glowDone(); ed.flash('南四局が終わったので、半荘はここまでです'); return; }
      // 前の局に戻って押し直したときは、もう作ってある次の局を開く
      const { kyoku, honba, kyotaku, scores } = nx.data.setup;
      const made = await findRound(round.game_id, kyoku, honba);
      if (made) {
        const was = made.editor.setup;
        const same = Number(was.kyotaku) === kyotaku && scores.every((p, i) => Number(was.scores[i]) === p);
        glowDone();
        nav(`/rounds/${made.id}`, { state: { flash: same ? `もう作ってある${nx.label}を開きました` : `もう作ってある${nx.label}を開きました。持ち点か供託が前の局の結果と違うので、確かめてください` } });
        return;
      }
      const rid = await createRound(round.game_id, nx.data as EditorData);
      glowDone();
      nav(`/rounds/${rid}`, { state: { flash: nx.ambiguous ? `${nx.label}を始めます（収支がすべて0なので親流れにしました。全員聴牌なら局を戻してください）` : `${nx.label}を始めます` } });
    } catch (e) { setGlow('off'); ed.flash(`次の局を作れませんでした：${errorText(e)}`); }
    finally { moving.current = false; setBusy(false); }
  }

  /** 写真から作った局のデータをエディタに入れ、天鳳形式も組んで保存する */
  async function applyPhoto(data: EditorData, randomHands: number[], pending?: { seat: number; text: string }[]) {
    const ed = api.current;
    if (!ed) return;
    ed.flush();
    beforePhoto.current = JSON.stringify(ed.getData());
    ed.setData(data);
    setShowPhoto(false);
    saver.current?.touch();
    const notSaved = (e: unknown) => ed.flash(`写真から入れましたが、まだ保存できていません：${errorText(e)}。この画面を開いていれば、自動でやり直します`);
    if (pending) {
      setPhotoTodo(pending.length ? pending : null);
      try { await persist(false); } catch (e) { return notSaved(e); }
      const hands = randomHands.length ? `。写っていない手牌（${randomHands.map((s) => data.names[s]).join('・')}）はランダムで補いました` : '';
      ed.flash(`写真のとおりに入れました${hands}${pending.length ? '。上の一覧を見て、鳴いた時期を直してください' : ''}。前の入力には「戻す」で戻せます`);
      glowDone();
      return;
    }
    setPhotoTodo(null);
    let built: Built | undefined;
    try { built = await persist(true); } catch (e) { return notSaved(e); }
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
          <Link to={back} className="rb-back" aria-label="戻る" onClick={onLeave(back)}>
            <svg width="8" height="14" viewBox="0 0 8 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 1 1 7l6 6" /></svg>戻る
          </Link>
          <b className="rb-label">{label}</b>
          <SavePill state={save === 'saved' && justSaved ? 'done' : save} since={dirtySince} wait={AUTOSAVE_MS} />
        </div>
        <div className="rb-acts">
        <Link to={`/rounds/${id}/review`} className="btnlink" onClick={onLeave(`/rounds/${id}/review`)}>振り返り</Link>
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
            <div className="row between"><b>写真の副露（鳴いた時期は仮）</b><button className="small-btn" onClick={() => setPhotoTodo(null)}>閉じる</button></div>
            <ul>{photoTodo.map((p, i) => <li key={i}><b>{api.current?.getData().names[p.seat] ?? ''}</b> {p.text}</li>)}</ul>
            <p className="quiet small">直し方：鳴いた家を選んで「副露」→ 相手の河の最後に置いた鳴かれた牌をタップ → 鳴いた後に切った牌を鳴いた家の河からタップ →「このチー（ポン）のまま確定」。鳴かれた牌が正しい位置に動きます。副露が2つ以上あるときは、先に鳴いたものから直してください。副露の牌そのものを直すときは、副露をタップして削除し、入れ直してください。</p>
          </section>
        </div>
      )}
      {showReviews && round && <div className="round-extra"><Reviews roundId={round.id} kyoku={round.kyoku} honba={round.honba} copyUrl={copyNagaUrl} /></div>}
      <EdgeGlow mode={glow} />
      <div ref={host} />
    </div>
  );
}
