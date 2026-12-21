import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref } from 'react';
import { aiName } from '../lib/aiName';
import { jobLine, jobShort, onMiaiAttached, useMiaiJob } from '../lib/miaiJob';
import { useFlash } from '../components/ui';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { parseTenhou } from '../core/tenhou';
import { replayFrames, type ReplayFrame } from '../core/replay';
import { findFrame, frameKey, withKanSteps, type ReviewFrame } from '../lib/kanStep';
import { errorText, supabase, type Member, type StudySession } from '../lib/supabase';
import { useMember } from '../lib/auth';
import { roundLabelOf, type RoundRow } from '../lib/data';
import { ReviewNav, sevColor, type Mark } from './ReviewNav';
import { Tile, useTileCss } from '../lib/tiles';
import { addHomework, targetSession } from '../lib/homework';
import { useConfirm } from '../lib/useConfirm';
import { ACTION_NAME, BAD_P, MIAI_BAD_P, bestOf, callBad, callMiss, decisionBad, decisionMisses, matchStats, mergeNaga, mjaiTile, riskyTiles, type MatchStat, type NagaCall, type NagaDecision, type NagaLoss, type NagaOther } from '../lib/naga';
import type { StoredNaga } from './Reviews';
import { NagaHand, ReviewTable } from './ReviewTable';
import { NagaHud } from './NagaLook';
import { kanToShow, outlookSeries, seatInfos, wallLeft } from '../lib/nagaLook';
import { NagaImport } from './SessionDetail';
import { GameSummary } from './GameSummary';
import { ConsiderCard } from '../components/ConsiderNote';
import { aiSite, kyokuDifficulty, stars, type Difficulty } from '../lib/difficulty';
import { IconBack, IconDown, IconGrip, IconUp } from '../components/icons';
import { dropIndex, reorderTypes } from '../lib/aiOrder';
import { MiaiPanel } from './MiaiLook';
import { shownDoraCount } from '../lib/doraShown';
import { fitTableWidth } from '../lib/stageFit';
import { evText, isBlankTap, kanChoices, lossText as evLossText } from '../lib/miaiLook';

// もしも局面（Miai を端末の中で動かす）。エンジンが大きいので、別に読み込む
const WhatIfPanel = lazy(() => import('../components/MiaiRun').then((m) => ({ default: m.WhatIfPanel })));

type Position = { id: string; seat: number; discard_index: number; conclusion: string; conclusion_by: string | null; updated_at: string };
type Comment = { id: string; position_id: string | null; author_id: string; speaker: string; body: string; tags: string[]; created_at: string };

const WIND = ['東', '南', '西', '北'];
const TAGS = ['押し引き', '手組み', '鳴き判断', '立直判断', '守備', '形式聴牌', '点数状況', 'その他'];
const posKey = (seat: number, idx: number) => `${seat}-${idx}`;

type GameRound = { id: string; kyoku: number; honba: number };
/** 半荘ごとに使い回すもの（局の一覧・勉強会・局ごとのAIの評価） */
/** sites：その局をかけたAI（NAGA・極雀・Miai・epsilon） */
type RoundAi = StoredNaga & { sites?: string[] };
type GameData = { gameId: string | null; sessionId: string | null; gameRounds: GameRound[]; ai: Record<string, RoundAi | null> };
type Loaded = GameData & { id: string; round: RoundRow };

async function loadGame(r: RoundRow): Promise<GameData> {
  const self = [{ id: r.id, kyoku: r.kyoku, honba: r.honba }];
  if (!r.game_id) return { gameId: null, sessionId: null, gameRounds: self, ai: await loadAi([r.id]) };
  const [g, gr] = await Promise.all([
    supabase.from('study_games').select('session_id').eq('id', r.game_id).maybeSingle(),
    supabase.from('study_rounds').select('id, kyoku, honba').eq('game_id', r.game_id),
  ]);
  if (gr.error) throw gr.error;
  const gameRounds = (gr.data as GameRound[]).some((x) => x.id === r.id) ? (gr.data as GameRound[]) : [...(gr.data as GameRound[]), ...self];
  return { gameId: r.game_id, sessionId: g.data?.session_id ?? null, gameRounds, ai: await loadAi(gameRounds.map((x) => x.id)) };
}
/** 局ごとに、取り込んだ解析（NAGA・極雀・Miai）をすべて並べる（同じレポートは新しい方だけ） */
async function loadAi(roundIds: string[]): Promise<Record<string, RoundAi | null>> {
  const res = await supabase.from('study_ai_reviews').select('round_id, naga, created_at').in('round_id', roundIds).not('naga', 'is', null).order('created_at', { ascending: false });
  if (res.error) throw res.error;
  const by = new Map<string, StoredNaga[]>();
  const seen = new Set<string>();
  for (const x of res.data ?? []) {
    const n = x.naga as StoredNaga | null;
    const key = `${x.round_id} ${n?.reportId}`;
    if (!n || seen.has(key)) continue;
    seen.add(key);
    by.set(x.round_id, [...(by.get(x.round_id) ?? []), n]);
  }
  // 極雀はモデル名だけで表示する（前に「極雀 …」で取り込んだものも）
  return Object.fromEntries(roundIds.map((rid) => {
    const list = (by.get(rid) ?? []).reverse();
    const merged = mergeNaga(list.map((x) => ({ ...x, types: x.types.map((t) => t.replace(/^極雀 /, '')) })));
    // どのAIにかけたか（局の難しさは2つ以上のAIにかけた局だけで出す）
    return [rid, merged && { ...merged, sites: [...new Set(list.map((x) => aiSite(x.reportId)))] }];
  }));
}

export function ReviewPage() {
  useTileCss();
  const { id } = useParams();
  const me = useMember();
  const [params, setParams] = useSearchParams();
  // 表示している局のデータ（局・半荘の局の一覧・AIの評価）。局を切り替えたら、全部そろってから一度に入れ替える。
  // 読み込み中は前の局をそのまま見せる（卓とAIの評価が別の局を指す瞬間を作らない）。
  // 返りが遅れた前の読み込みは捨てる（最後に押した局で止まる）
  const [data, setData] = useState<Loaded | null>(null);
  const gameRef = useRef<GameData | null>(null);
  const rid = data?.id;
  const round = data?.round ?? null;
  const loading = !data || data.id !== id;
  // 評価・卓・切り替えが1画面に収まるよう、局を開いたらそこまで送る
  const stageRef = useRef<HTMLDivElement>(null);
  const scrolledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!stageRef.current || !rid || scrolledFor.current === rid) return;
    scrolledFor.current = rid;
    stageRef.current.scrollIntoView({ block: 'start' });
  });
  const [positions, setPositions] = useState<Position[]>([]);
  const [comments, setComments] = useState<Comment[]>([]);
  const [members, setMembers] = useState<Record<string, string>>({});
  const [err, setErr] = useState('');
  const [seatFilter, setSeatFilter] = useState<number | 'all'>('all');
  const [nagaType, setNagaType] = useState(0);
  // AI（タイプ）の並び順（名前の並び）。選んだ順は保存して、ほかの局・半荘でも使う
  const [typeOrder, setTypeOrder] = useState<string[]>(() => loadPrefs().order ?? []);
  const chooseOrder = (o: string[]) => { setTypeOrder(o); savePrefs({ order: o }); };
  // 評価欄の見せ方：NAGA風（上に得点ボード・手牌に推奨度と危険度の棒・NAGAの一言、AIを並べる。前の「いつもの」）か、Miai風（第一候補と実際・守備と攻撃の表）。選んだものは保存する
  const [look, setLook] = useState<Look>(() => (loadPrefs().look === 'miai' ? 'miai' : 'list'));
  const chooseLook = (l: Look) => { setLook(l); savePrefs({ look: l }); };
  // 手前に置く家：null＝自家（入力した人の席）、'follow'＝打牌した家に合わせて毎回回す
  const [viewSeat, setViewSeat] = useState<number | 'follow' | null>(null);
  const [nagaMsg, setNagaMsg] = useState('');
  const naga = data ? data.ai[data.id] ?? null : null;
  const gameRounds = data?.gameRounds ?? [];

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await supabase.from('study_rounds').select('*').eq('id', id!).maybeSingle();
        if (cancelled) return;
        if (r.error) throw r.error;
        if (!r.data) return setErr('この局は見つかりませんでした');
        const rd = r.data as RoundRow;
        // 同じ半荘の局の一覧とAIの評価は、半荘が変わるまで使い回す（局の切り替えを速く）
        let g = gameRef.current;
        if (!g || !rd.game_id || g.gameId !== rd.game_id || !g.gameRounds.some((x) => x.id === rd.id)) g = await loadGame(rd);
        if (cancelled) return;
        gameRef.current = g;
        setErr('');
        setData({ id: rd.id, round: rd, ...g });
      } catch (e) { if (!cancelled) setErr(errorText(e)); }
    })();
    return () => { cancelled = true; };
  }, [id]);
  // 取り込んだ後に、AIの評価だけ読み直す
  const reloadAi = useCallback(async () => {
    const g = gameRef.current;
    if (!g) return;
    try {
      const ai = await loadAi(g.gameRounds.map((x) => x.id));
      if (gameRef.current !== g) return;
      gameRef.current = { ...g, ai };
      setData((d) => (d && d.gameId === g.gameId ? { ...d, ai } : d));
    } catch (e) { setErr(errorText(e)); }
  }, []);
  // jandemy の中で Miai が解析を続けているとき、この半荘の局に付くたびに読み直す（開き直さなくても出る）
  const miaiJob = useMiaiJob();
  const miaiHere = !!miaiJob && gameRounds.some((r) => miaiJob.roundIds.includes(r.id));
  // 解析が全部終わったら、短いお知らせを出す（すぐ消える）
  const flash = useFlash();
  const wasRunning = useRef(false);
  useEffect(() => {
    const running = !!(miaiHere && miaiJob?.running);
    if (wasRunning.current && !running && miaiJob) flash(jobLine(miaiJob));
    wasRunning.current = running;
  }, [miaiHere, miaiJob, flash]);
  useEffect(() => onMiaiAttached((roundId) => {
    if (gameRef.current?.gameRounds.some((r) => r.id === roundId)) reloadAi();
  }), [reloadAi]);
  useEffect(() => {
    supabase.from('study_members').select('id, display_name').then((m) => {
      if (m.data) setMembers(Object.fromEntries((m.data as Member[]).map((x) => [x.id, x.display_name])));
    });
  }, []);

  const ridRef = useRef(rid);
  ridRef.current = rid;
  const loadNotes = useCallback(async () => {
    if (!rid) return;
    const [p, c] = await Promise.all([
      supabase.from('study_positions').select('id, seat, discard_index, conclusion, conclusion_by, updated_at').eq('round_id', rid),
      supabase.from('study_comments').select('id, position_id, author_id, speaker, body, tags, created_at').eq('round_id', rid).order('created_at'),
    ]);
    if (ridRef.current !== rid) return; // 別の局に移った後に返ってきた分は捨てる
    if (p.error || c.error) return setErr(errorText(p.error ?? c.error));
    setPositions(p.data as Position[]);
    setComments(c.data as Comment[]);
  }, [rid]);
  useEffect(() => { setPositions([]); setComments([]); loadNotes(); }, [loadNotes]);

  // 他のメンバーのコメントもその場で反映する（Realtime が使えなければ、開き直したときに反映）
  useEffect(() => {
    if (!rid) return;
    const ch = supabase.channel(`review-${rid}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'study_comments', filter: `round_id=eq.${rid}` }, () => loadNotes())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'study_positions', filter: `round_id=eq.${rid}` }, () => loadNotes())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [rid, loadNotes]);

  const replay = useMemo(() => {
    if (!round?.tenhou_json) return null;
    try {
      const log = parseTenhou(JSON.stringify(round.tenhou_json));
      return { log, frames: withKanSteps(replayFrames(log)) };
    } catch (e) { return { error: (e as Error).message }; }
  }, [round]);

  const nagaOf = useMemo(() => {
    const map = new Map<string, NagaDecision>();
    for (const d of naga?.kyoku.decisions ?? []) map.set(posKey(d.seat, d.discardIndex), d);
    return map;
  }, [naga]);
  // 打牌（家-何打目）ごとの、ほかの家の鳴きの判断
  const callsOf = useMemo(() => {
    const map = new Map<string, NagaCall[]>();
    for (const c of naga?.kyoku.calls ?? []) { const k = posKey(c.from, c.discardIndex); map.set(k, [...(map.get(k) ?? []), c]); }
    return map;
  }, [naga]);
  const frames: ReviewFrame[] = replay && 'frames' in replay ? replay.frames! : [];
  // 1人に絞ったときは、その家の打牌に加えて、その家が鳴ける（鳴き・ロンの判断がある）ほかの家の打牌でも止まる
  const callFor = (f: ReviewFrame, seat: number) => !f.end && !f.kanStep && (callsOf.get(posKey(f.seat, f.discardIndex)) ?? []).some((c) => c.seat === seat);
  // 「自分」の判断がある局面（自分の打牌と、自分が鳴ける打牌）。全員のときはすべての局面
  const shown = frames.map((f, i) => ({ f, i })).filter(({ f }) => seatFilter === 'all' || !!f.end || f.seat === seatFilter || callFor(f, seatFilter));
  // 局面は URL の ?p=家-何打目 で持つ（その局面へのリンクを共有できる）
  const indexOf = (q: string | null) => {
    if (q === 'end') return Math.max(0, frames.length - 1);
    if (q) { const i = findFrame(frames, q); if (i >= 0) return i; }
    return shown[0]?.i ?? 0;
  };
  // 読み込み中は前の局の局面のまま（URL はもう次の局を指している）
  const lastIndex = useRef(0);
  const curIndex = loading ? Math.min(lastIndex.current, Math.max(0, frames.length - 1)) : indexOf(params.get('p'));
  lastIndex.current = curIndex;
  const cur = frames[curIndex];
  const go = (i: number) => { const f = frames[i]; if (f && !loading) setParams({ p: frameKey(f) }, { replace: true }); };

  const commentCount = useMemo(() => {
    const byPos = new Map<string, number>();
    for (const c of comments) {
      const ps = positions.find((x) => x.id === c.position_id);
      if (ps) byPos.set(posKey(ps.seat, ps.discard_index), (byPos.get(posKey(ps.seat, ps.discard_index)) ?? 0) + 1);
    }
    for (const ps of positions) if (ps.conclusion) byPos.set(posKey(ps.seat, ps.discard_index), byPos.get(posKey(ps.seat, ps.discard_index)) ?? 0);
    return byPos;
  }, [comments, positions]);

  /** その局面で、基準のタイプと違ったこと（打牌・立直・槓・鳴き） */
  const names = round?.editor.names ?? ['', '', '', ''];
  // 前に選んだ「打牌の絞り込み」「手前」「基準のタイプ」を、別の局・半荘でも名前で選び直す
  const namesKey = names.join('\u0001');
  useEffect(() => {
    if (!round) return;
    const pr = loadPrefs();
    const at = (n: string | undefined) => (n ? names.indexOf(n) : -1);
    setSeatFilter(pr.seat && pr.seat !== 'all' && at(pr.seat) >= 0 ? at(pr.seat) : 'all');
    setViewSeat(pr.view === 'follow' ? 'follow' : pr.view && at(pr.view) >= 0 ? at(pr.view) : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round?.id, namesKey]);
  useEffect(() => {
    if (!naga) return;
    const t = loadPrefs().type;
    const i = t ? naga.types.indexOf(t) : -1;
    setNagaType(i >= 0 ? i : 0);
  }, [naga]);
  const chooseSeat = (v: number | 'all') => { setSeatFilter(v); savePrefs({ seat: v === 'all' ? 'all' : names[v] }); };
  const chooseView = (v: number | 'follow') => { setViewSeat(v); savePrefs({ view: v === 'follow' ? 'follow' : names[v] }); };
  const chooseType = (i: number) => { setNagaType(i); if (naga?.types[i]) savePrefs({ type: naga.types[i] }); };
  // 手前に置く家：NAGAの結果があれば打牌した家（その手牌の下に評価の棒が出る）、なければ選んだ家か自家
  const viewMode: number | 'follow' = viewSeat ?? (seatFilter !== 'all' ? seatFilter : naga ? 'follow' : round?.editor.me ?? 0);
  const viewOf = (f: ReplayFrame) => (viewMode === 'follow' ? (f.end?.winner ?? f.seat) : viewMode);
  // 表示：NAGA風（NAGAの結果があるときだけ）
  const nagaLook = !!naga && look === 'list';
  const fitStage = nagaLook;
  const [tableW, setTableW] = useState<number | null>(null);
  const [roundsEl, setRoundsEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const st = stageRef.current;
    if (!fitStage || !st) return;
    const fit = () => {
      // AIの並び替えの間は欄が伸びるが、卓の大きさは変えない（つかんだ行が動かないように）
      if (st.querySelector('.naga-body.sorting')) return;
      const tb = st.querySelector<HTMLElement>('.rtable');
      const t = tb?.getBoundingClientRect();
      if (!t?.width) return;
      const top = document.querySelector('header.top')?.getBoundingClientRect().height ?? 0;
      // 卓は画面の幅の88%より小さくしない（局面図が読めなくならないように。AIがとても多いときは、スライダーが少し下にはみ出す）
      setTableW(fitTableWidth({ vh: Math.max(window.innerHeight, document.documentElement.clientHeight), top, others: st.getBoundingClientRect().height - t.height, maxW: st.clientWidth, ratio: t.height / t.width, min: Math.round(st.clientWidth * 0.88) }));
    };
    fit();
    const ro = new ResizeObserver(fit);
    for (const el of Array.from(st.children)) if (!el.classList.contains('rtable')) ro.observe(el);
    window.addEventListener('resize', fit);
    return () => { ro.disconnect(); window.removeEventListener('resize', fit); };
  }, [fitStage, rid, naga?.types.length]);
  // 終局の見込みのグラフは、自分（絞り込んだ家）か、手前に決めた家、どちらも無ければ入力した人の席の見込み
  const graphSeat = seatFilter !== 'all' ? seatFilter : viewMode !== 'follow' ? viewMode : round?.editor.me ?? 0;
  const graph = useMemo(() => (nagaLook && replay && 'frames' in replay ? outlookSeries(replay.frames!, (s, i) => nagaOf.get(posKey(s, i))?.outlook, graphSeat) : undefined),
    [nagaLook, replay, nagaOf, graphSeat]);
  const label = round ? roundLabelOf(round.kyoku, round.honba) : '';
  // 局の難しさ（2つ以上のAIにかけた局だけ）
  const difficulty = useMemo(() => kyokuDifficulty(naga), [naga]);
  // 同じ半荘の前後の局（局の最後で ▶、最初で ◀ を押すとそこへ移る）
  const navigate = useNavigate();
  const ordered = [...gameRounds].sort((a, b) => a.kyoku - b.kyoku || a.honba - b.honba);
  // AIと違った局面の印。自分（絞り込んだ家）の打牌と鳴きの判断だけ。色は実際の選択の評価
  const marks: Mark[] = naga ? frames.flatMap((f, i): Mark[] => {
    if (f.end) return [];
    const d = nagaOf.get(posKey(f.seat, f.discardIndex));
    // 槓の直前の局面：槓の判断が違ったとき
    if (f.kanStep) {
      const k = d?.kan?.[nagaType];
      return d && k && (seatFilter === 'all' || f.seat === seatFilter) && bestOf(k) !== (d.realKan ?? 'skip') ? [{ i, kind: '槓', p: k[d.realKan ?? 'skip'] ?? 0 }] : [];
    }
    if (d && (seatFilter === 'all' || f.seat === seatFilter)) {
      // 槓の判断は、槓の直前の局面の印にする（槓をしなかったときは、この打牌の局面）
      const miss = decisionMisses(d, nagaType).filter((x) => x !== '槓' || !d.realKan || d.realKan === 'skip');
      if (miss.length) {
        const p = miss.includes('打牌') ? d.realP[nagaType] : miss.includes('立直') ? (d.realRiichi ? d.riichi[nagaType] : 1 - (d.riichi[nagaType] ?? 0)) : d.realP[nagaType];
        return [{ i, kind: '打', p: markP(p, d.loss?.[nagaType], decisionBad(d, nagaType, naga.types[nagaType])) }];
      }
    }
    const c = (callsOf.get(posKey(f.seat, f.discardIndex)) ?? []).find((x) => (seatFilter === 'all' || x.seat === seatFilter) && callMiss(x, nagaType));
    return c ? [{ i, kind: '鳴', p: markP(c.opts[nagaType]?.[c.real] ?? 0, c.loss?.[nagaType], callBad(c, nagaType, naga.types[nagaType])) }] : [];
  }) : [];
  const toRound = (r: { id: string }, end = false) => navigate(`/rounds/${r.id}/review${end ? '?p=end' : ''}`);
  // 対局のまとめ（半荘の結果発表）。?sum=1 で開く（最後の局の「次局」と、上の「結果へ」から）
  const showSummary = params.get('sum') === '1';
  const openSummary = () => setParams((q) => { const n = new URLSearchParams(q); n.set('sum', '1'); return n; });
  const closeSummary = useCallback(() => setParams((q) => { const n = new URLSearchParams(q); n.delete('sum'); return n; }, { replace: true }), [setParams]);
  const hasAi = !!data && Object.values(data.ai).some(Boolean);
  /** 指摘を復習する：その家・そのAIの最初の悪手（無ければAIと違った判断）へ。自分をその家、基準をそのAIにする */
  const reviewFrom = (seat: number, type: string) => {
    if (!data) return;
    chooseSeat(seat);
    savePrefs({ type });
    if (naga) { const i = naga.types.indexOf(type); if (i >= 0) setNagaType(i); }
    const pick = (bad: boolean) => {
      for (const r of ordered) {
        const n = data.ai[r.id];
        const ti = n?.types.indexOf(type) ?? -1;
        if (!n || ti < 0) continue;
        const hits = [
          ...n.kyoku.decisions.filter((d) => d.seat === seat && (bad ? decisionBad(d, ti, type) : decisionMisses(d, ti).length > 0)).map((d) => ({ s: d.seat, i: d.discardIndex })),
          ...(n.kyoku.calls ?? []).filter((c) => c.seat === seat && (bad ? callBad(c, ti, type) : callMiss(c, ti))).map((c) => ({ s: c.from, i: c.discardIndex })),
        ];
        if (hits.length) return { r, h: hits[0] };
      }
      return null;
    };
    const f = pick(true) ?? pick(false);
    if (f) navigate(`/rounds/${f.r.id}/review?p=${posKey(f.h.s, f.h.i)}`);
    else closeSummary();
  };
  /** 検討ノートを、その局面のコメントとして残す（局面の行が無ければ作る） */
  const saveNote = async (seat: number, discardIndex: number, body: string) => {
    if (!rid) return;
    let pid = positions.find((x) => x.seat === seat && x.discard_index === discardIndex)?.id;
    if (!pid) {
      const { data: row, error } = await supabase.from('study_positions')
        .upsert({ round_id: rid, seat, discard_index: discardIndex }, { onConflict: 'round_id,seat,discard_index' }).select('id').single();
      if (error) throw new Error(errorText(error));
      pid = row.id as string;
    }
    const { error } = await supabase.from('study_comments').insert({ round_id: rid, position_id: pid, speaker: me.display_name, body, tags: ['検討ノート'] });
    if (error) throw new Error(errorText(error));
    loadNotes();
  };
  const back = data?.sessionId ? `/sessions/${data.sessionId}` : '/';
  const setup = replay && 'log' in replay ? replay.log!.setup : null;
  const titleNode = cur && setup ? (
              <div className="rv-title">
                <b>{cur.end ? endTitle(cur, names) : `${WIND[(cur.seat - setup.kyoku % 4 + 4) % 4]}家 ${names[cur.seat]}・${cur.kanStep ? '槓の判断' : `${cur.discardIndex + 1}打目`}`}</b>
                <small className="quiet">{cur.end ? cur.end.points : cur.kanStep ? `${ACTION_NAME[cur.kanStep]}する前` : cur.riichi ? '立直宣言' : cur.tsumogiri ? 'ツモ切り' : '手出し'}{seatFilter !== 'all' && cur.seat !== seatFilter && callFor(cur, seatFilter) ? '・鳴き判断' : ''}</small>
              </div>
  ) : null;
  const optsNode = (
            <div className="rv-opts">
              <select value={String(seatFilter)} onChange={(e) => chooseSeat(e.target.value === 'all' ? 'all' : Number(e.target.value))}>
                <option value="all">自分：全員</option>
                {[0, 1, 2, 3].map((s) => <option key={s} value={s}>自分：{names[s]}</option>)}
              </select>
              <select value={String(viewMode)} onChange={(e) => chooseView(e.target.value === 'follow' ? 'follow' : Number(e.target.value))} aria-label="手前に置く家">
                <option value="follow">手前：打牌した家</option>
                {[0, 1, 2, 3].map((s) => <option key={s} value={s}>手前：{names[s]}</option>)}
              </select>
              {naga && (
                <select value={look} onChange={(e) => chooseLook(e.target.value === 'miai' ? 'miai' : 'list')} aria-label="評価の見せ方">
                  <option value="list">表示：NAGA風</option>
                  <option value="miai">表示：Miai風</option>
                </select>
              )}
            </div>
  );

  // NAGA風：上から 得点ボード → 卓 → AIの評価 → スライダーと操作ボタン を、ヘッダーの下の画面1枚に収める（スクショで共有しやすく）。
  // AIの評価の欄の高さはAIの数で決まる（局面ごとに変わらない）ので、卓の幅をその残りに合わせる。自分・手前・表示の切り替えは下に置く
  const navNode = (
    <ReviewNav count={frames.length} curIndex={curIndex} go={go} marks={marks} own={shown.map(({ i }) => i)} play={nagaLook} graph={graph}
      rounds={ordered} roundId={id!} toRound={toRound} onSummary={hasAi ? openSummary : undefined}
      roundsTarget={fitStage ? roundsEl : undefined}>{fitStage ? null : optsNode}</ReviewNav>
  );
  return (
    <main className="review">
      {/* jandemy の中の Miai の解析中：スクショの邪魔にならないよう、ヘッダーの中に小さく出す（詳しくは title） */}
      {miaiHere && miaiJob.running && <span className="miai-job-pill" role="status" title={jobLine(miaiJob)}>{jobShort(miaiJob)}</span>}
      <p className="row between"><Link to={back} className="back-link"><IconBack />勉強会</Link><span className="row">{hasAi && <button className="link" onClick={openSummary}>対局のまとめ</button>}<Link to={`/rounds/${rid ?? id}`}>この局の入力へ</Link></span></p>
      {err && <p className="bad">{err}</p>}
      {round && <h2>{label}の振り返り <small className="quiet">{round.summary}</small></h2>}
      {round && difficulty && <DifficultyLine list={difficulty} seat={seatFilter} names={names} dealer={round.kyoku % 4} />}
      {round && !round.tenhou_json && (
        <div className="card"><p>この局はまだ天鳳形式になっていません。<Link to={`/rounds/${rid}`}>入力画面</Link>で結果まで入れて「保存」すると振り返れます。</p></div>
      )}
      {replay && 'error' in replay && <p className="bad">牌譜を再生できませんでした：{replay.error}</p>}
      {cur && replay && 'log' in replay && (
        <>
          {naga && nagaMsg && <p className="small">{nagaMsg}</p>}
          {/* 上から 卓 → 局面の切り替え → AIの評価（卓とボタンは局面・局で動かない） */}
          <div className={`rv-stage ${loading ? 'loading' : ''} ${fitStage ? 'fit' : ''}`} ref={stageRef} aria-busy={loading}
            style={fitStage && tableW ? { ['--table-w' as string]: `${tableW}px` } : undefined}
            onClick={look === 'miai' ? (e) => { if (isBlankTap(e.target as Element, !!window.getSelection()?.toString())) go(curIndex + 1); } : undefined}>
          {(() => {
            const rs = replay.log!.setup;
            const afterDiscard = seatFilter !== 'all' && cur.seat !== seatFilter && callFor(cur, seatFilter);
            const dora = rs.doraIndicators.slice(0, shownDoraCount(frames, curIndex, rs.doraIndicators.length, afterDiscard));
            return (
              <>
              {/* 得点ボード（局・4家の点数と聴牌率）は卓の上。局を開いたときはヘッダーのすぐ下に来るよう送る（.rv-stage の scroll-margin-top） */}
              {nagaLook && <NagaHud setup={{ ...rs, doraIndicators: dora }} frame={cur} names={names} view={viewOf(cur)} left={wallLeft(cur.seats)}
                others={cur.kanStep ? undefined : nagaOf.get(posKey(cur.seat, cur.discardIndex))?.others} />}
              <ReviewTable frame={cur} names={names} setup={{ ...rs, doraIndicators: dora }} randomized={round!.randomized_seats}
                view={viewOf(cur)} naga={cur.kanStep ? undefined : nagaOf.get(posKey(cur.seat, cur.discardIndex))} nagaType={nagaType}
                others={nagaOf.get(posKey(cur.seat, cur.discardIndex))?.others}
                afterDiscard={afterDiscard} nagaLook={nagaLook} kan={nagaLook ? kanToShow(nagaOf.get(posKey(cur.seat, cur.discardIndex)), nagaType, !!cur.kanStep) : undefined}
                info={nagaLook && !cur.kanStep ? seatInfos(nagaOf.get(posKey(cur.seat, cur.discardIndex)), nagaType) : undefined} />
              </>
            );
          })()}
          {!fitStage && navNode}
          {naga ? (() => {
            const decision = seatFilter !== 'all' && cur.seat !== seatFilter ? undefined : nagaOf.get(posKey(cur.seat, cur.discardIndex));
            const panel = (
            <NagaPanel head={titleNode} naga={naga} frame={cur} decision={decision} type={nagaType} setType={chooseType}
              showHand={viewOf(cur) !== cur.seat} calls={cur.kanStep ? [] : (callsOf.get(posKey(cur.seat, cur.discardIndex)) ?? []).filter((c) => seatFilter === 'all' || cur.seat === seatFilter || c.seat === seatFilter)}
              names={names} order={typeOrder} setOrder={chooseOrder} />
            );
            if (look === 'miai') return <MiaiPanel head={titleNode} naga={naga} frame={cur} decision={decision} type={nagaType} setType={chooseType} fallback={panel} />;
            return panel;
          })() : <div className="card rv-top">{titleNode}</div>}
          {fitStage && navNode}
          </div>
          {fitStage && <div className="card rv-opts-card"><div ref={setRoundsEl} />{optsNode}</div>}
          {cur.end && hasAi && ordered[ordered.length - 1]?.id === rid && (
            <button className="primary wide gs-open" onClick={openSummary}>対局のまとめを見る</button>
          )}
          {!naga && (
            <details className="card naga-none" open={!!nagaMsg}>
              <summary><b>AIの評価</b> <small className="quiet">この局にはまだ取り込まれていません（開いてNAGA・極雀・MiaiのURLを貼る）</small></summary>
              <NagaImport rounds={gameRounds.length ? gameRounds : [{ id: rid!, kyoku: round!.kyoku, honba: round!.honba }]} onDone={(m) => { setNagaMsg(m); reloadAi(); }} />
              {nagaMsg && <p className="small">{nagaMsg}</p>}
            </details>
          )}
          {data && Object.values(data.ai).some(Boolean) && (
            <AiStats types={sortTypes(allTypes(data), typeOrder)} round={naga ? matchStats([naga], seatFilter) : []}
              game={matchStats(Object.values(data.ai).filter((x): x is StoredNaga => !!x), seatFilter)}
              who={seatFilter === 'all' ? '全員' : names[seatFilter]} />
          )}
          {commentCount.size > 0 && (
            <div className="chips">
              <small className="quiet">話した局面：</small>
              {frames.map((f, i) => ({ f, i })).filter(({ f }) => !f.kanStep && commentCount.has(posKey(f.seat, f.discardIndex))).map(({ f, i }) => (
                <button key={i} className={`chip ${i === curIndex ? 'on' : ''}`} onClick={() => go(i)}>
                  {names[f.seat]} {f.discardIndex + 1}打目{commentCount.get(posKey(f.seat, f.discardIndex)) ? `（${commentCount.get(posKey(f.seat, f.discardIndex))}）` : ''}
                </button>
              ))}
            </div>
          )}
          {cur.end && cur.end.yaku.length > 0 && <p className="small">{cur.end.yaku.join('・')}</p>}
          {!cur.end && !cur.kanStep && (
            <ConsiderCard key={`cn-${rid}-${posKey(cur.seat, cur.discardIndex)}`} frame={cur} names={names}
              setup={{ ...replay.log!.setup, doraIndicators: replay.log!.setup.doraIndicators.slice(0, shownDoraCount(frames, curIndex, replay.log!.setup.doraIndicators.length)) }}
              decision={nagaOf.get(posKey(cur.seat, cur.discardIndex))} types={naga?.types ?? []} lossUnit={naga?.kyoku.lossUnit} baseType={nagaType}
              onSave={(body) => saveNote(cur.seat, cur.discardIndex, body)} />
          )}
          {!cur.end && !cur.kanStep && round?.tenhou_json && (
            <Suspense fallback={null}>
              <WhatIfPanel key={`${rid}-${posKey(cur.seat, cur.discardIndex)}`} tenhouJson={round.tenhou_json} seat={cur.seat} discardIndex={cur.discardIndex} names={names} />
            </Suspense>
          )}
          <PositionNotes
            key={`${rid}-${posKey(cur.seat, cur.discardIndex)}`}
            roundId={rid!} seat={cur.seat} discardIndex={cur.discardIndex}
            position={positions.find((x) => x.seat === cur.seat && x.discard_index === cur.discardIndex)}
            comments={comments} members={members} meId={me.id} meName={me.display_name} onChanged={loadNotes}
            title={cur.end ? endTitle(cur, names) : `${names[cur.seat]}の${cur.discardIndex + 1}打目`}
          />
        </>
      )}
      {round && (
        <PositionNotes key={rid} roundId={rid!} seat={null} discardIndex={null} position={undefined} comments={comments} members={members}
          meId={me.id} meName={me.display_name} onChanged={loadNotes} title="この局全体" />
      )}
      {showSummary && data && hasAi && (
        <GameSummary rounds={ordered} ai={data.ai} me={round?.editor.me ?? 0} types={sortTypes(allTypes(data), typeOrder)}
          initialType={naga?.types[nagaType] ?? loadPrefs().type} initialSeat={seatFilter === 'all' ? null : seatFilter}
          onClose={closeSummary} onStart={() => ordered[0] && navigate(`/rounds/${ordered[0].id}/review`)} onReview={reviewFrom} />
      )}
    </main>
  );
}

const pct = (p: number | null | undefined) => (p == null ? '―' : `${Math.round(p * 100)}%`);
/** 印の色のもと。損失の見積もりがあれば、損失悪手だけを赤（5%未満）にし、ほかは5%以上にそろえる */
const markP = (p: number | null | undefined, loss: NagaLoss | null | undefined, bad: boolean) => (loss ? (bad ? 0 : Math.max(p ?? 0, 0.05)) : p ?? null);
/** 予測損失の書き方（狭い画面で行が折り返さないよう短く）。0.05 未満は損がほぼ無いので出さない */
const lossText = (pt: number) => (pt < 0.05 ? null : `−${pt.toFixed(1)}`);
/** 実際の手の評価：補正推奨度と、損失の見積もりがあれば予測損失と損失悪手の札 */
/** 実際の手が候補に並んでいないときだけ、その評価を右端に出す（並んでいれば候補の枠で分かるので、行を短くする） */
function RealP({ p, ok, loss, unit, shown }: { p: number | null | undefined; ok: boolean; loss?: NagaLoss | null; unit?: string | null; shown: boolean }) {
  if (shown) return <span />;
  if (!loss) return <span className="rp" style={{ color: ok ? undefined : sevColor(p) }}>実際{pct(p)}</span>;
  return (
    <span className="rp" style={{ color: ok ? undefined : loss.bad ? sevColor(0) : sevColor(Math.max(p ?? 0, 0.05)) }} title={`予測損失（${unit ?? 'pt'}）`}>
      実際{pct(p)}{!ok && lossText(loss.pt) && <small className="loss">{lossText(loss.pt)}</small>}
    </span>
  );
}
/** 一致・違う・悪手（損失悪手）の札 */
function Verdict({ ok, bad, label }: { ok: boolean; bad?: boolean; label: string }) {
  if (bad) return <span className="mark bad" title="損失悪手">悪手</span>;
  return <span className={`mark ${ok ? 'ok' : 'ng'}`} title={label}>{ok ? '一致' : label}</span>;
}
function MTile({ p, cls = 'sm' }: { p: string | null; cls?: string }) {
  const t = p ? mjaiTile(p) : null;
  return t ? <Tile t={t} cls={cls} /> : <span className="quiet">―</span>;
}

/** NAGAの推奨と実際の打牌を並べる（卓と一緒に1画面に収まるよう、タイプごとに1行）。違う打牌の局面へも飛べる */
function NagaPanel({ head, naga, frame, decision, type, setType, showHand, calls, names, order, setOrder }: {
  head: ReactNode;
  naga: StoredNaga; frame: ReviewFrame; decision: NagaDecision | undefined; type: number; setType: (n: number) => void; showHand: boolean;
  calls: NagaCall[]; names: string[]; order: string[]; setOrder: (o: string[]) => void;
}) {
  // タイプを、選んだ並び順で上から並べる（ti はレポートの中の番号のまま）
  const idx = orderIdx(naga.types, order);
  const rowsOf = <T,>(f: (t: string, ti: number) => T) => idx.map((ti) => f(naga.types[ti], ti));
  const [sorting, setSorting] = useState(false);
  // この局に無いタイプの順も残す（後ろに付ける）
  const move = (from: number, to: number) => setOrder(reorderTypes(idx.map((ti) => naga.types[ti]), order, from, to));
  const callsRef = useRef<HTMLDivElement>(null);
  const riskRef = useRef<HTMLDivElement>(null);
  // 局面が変わったら評価欄を一番上から
  const bodyKey = `${frame.seat}-${frame.discardIndex}-${!!frame.end}`;
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => { bodyRef.current?.scrollTo({ top: 0 }); }, [bodyKey]);
  const hasRiichi = !!decision && decision.riichi.some((r) => r != null);
  const hasKan = !!decision?.kan?.some((k) => k);
  // 槓の直前の局面では槓の判断だけ。槓をした打牌の局面では、槓の判断は出さない（槓の直前の局面にある）
  const kanStep = !!frame.kanStep;
  const kanDone = !!decision?.realKan && decision.realKan !== 'skip';
  const opts = (o: Record<string, number> | null) => (o ? Object.entries(o).filter(([, p]) => p >= 0.005).sort((a, b) => b[1] - a[1]) : []);
  return (
    <div className="card naga compact" data-kyoku={`${naga.kyoku.kyoku}-${naga.kyoku.honba}`}>
      <div className="naga-head">
        {head}
        {decision && calls.length > 0 && <button className="to-calls" onClick={() => callsRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })}>鳴き判断↓</button>}
        {decision?.others && !frame.end && !kanStep && calls.length === 0 && <button className="to-calls" onClick={() => riskRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })}>危険度↓</button>}
        <select value={type} onChange={(e) => setType(Number(e.target.value))} aria-label="基準のタイプ">
          {rowsOf((t, i) => <option key={i} value={i}>基準：{aiName(t)}</option>)}
        </select>
        {naga.types.length > 1 && <button className={`sort-btn ${sorting ? 'on' : ''}`} onClick={() => setSorting(!sorting)} aria-label="AIの並び替え">{sorting ? '完了' : '並び替え'}</button>}
      </div>
      <div className={`naga-body ${sorting ? 'sorting' : ''}`} ref={bodyRef} style={{ ['--types' as string]: naga.types.length }}>
      {sorting ? <AiOrderList names={idx.map((ti) => naga.types[ti])} onMove={move} /> : <>
      {decision && !frame.end && !kanStep && showHand && <NagaHand s={frame.seats[frame.seat]} naga={decision} nagaType={type} cutTile={frame.tile} />}
      {kanStep ? (hasKan ? null : <p className="quiet small">この槓にはAIの評価がありません</p>) : decision ? (
        <div className="naga-rows">
          {rowsOf((t, ti) => {
            const miss = decisionMisses(decision, ti);
            const ok = miss.length === 0;
            if (decision.pred[ti] == null && decision.top[ti].length === 0 && decision.riichi[ti] == null) {
              return <div key={ti} className={`naga-row ${ti === type ? 'base' : ''}`} onClick={() => setType(ti)}><span className="nm">{shortType(t)}</span><span className="mark">―</span><span className="quiet">この家は解析していません</span><span /></div>;
            }
            return (
              <div key={ti} className={`naga-row ${ok ? 'ok' : 'ng'} ${ti === type ? 'base' : ''}`} onClick={() => setType(ti)}>
                <span className="nm">{shortType(t)}</span>
                <Verdict ok={ok} bad={decision.loss?.[ti]?.bad} label={miss.length === 1 && miss[0] !== '打牌' ? `${miss[0]}違う` : '違う'} />
                <span className="cands">
                  {decision.top[ti].map((c, ci) => {
                    const l = ci > 0 ? decision.lossDist?.[ti]?.[c.tile.replace(/r$/, '')] : undefined;
                    return <span key={c.tile} className={`cand ${c.tile.replace(/r$/, '') === decision.real.replace(/r$/, '') ? 'is-real' : ''}`}><MTile p={c.tile} />{pct(c.p)}{l != null && lossText(l) && <small className="loss" title="予測損失">{lossText(l)}</small>}</span>;
                  })}
                  {decision.top[ti].length === 0 && <span className="quiet">―</span>}
                </span>
                <RealP p={decision.realP[ti]} ok={ok} loss={decision.loss?.[ti]} unit={naga.kyoku.lossUnit?.[ti]} shown={decision.top[ti].some((c) => c.tile.replace(/r$/, '') === decision.real.replace(/r$/, ''))} />
              </div>
            );
          })}
          {decision.loss?.some(Boolean) && <small className="quiet loss-note">−の数字は予測損失（第一候補より損をする見込み）。悪手＝損失悪手</small>}
        </div>
      ) : calls.length > 0 ? null : <p className="quiet small">{frame.end ? '局の終わりです' : 'この打牌にはAIの評価がありません（解析していない家か、打牌が1つしか選べない局面など）'}</p>}
      {decision && hasRiichi && !kanStep && (
        <div className="naga-sub">
          <div className="sub-head"><b>立直判断</b><span>実際：{decision.realRiichi ? '立直した' : '立直しない'}</span></div>
          {rowsOf((t, ti) => {
            const r = decision.riichi[ti];
            if (r == null) return null;
            const ok = (r >= 0.5) === !!decision.realRiichi;
            return <div key={ti} className={`naga-row sub ${ti === type ? 'base' : ''}`} onClick={() => setType(ti)}><span className="nm">{shortType(t)}</span><span className={`mark ${ok ? 'ok' : 'ng'}`}>{ok ? '一致' : '違う'}</span><span>立直 {pct(r)}・しない {pct(1 - r)}</span><span /></div>;
          })}
        </div>
      )}
      {decision && hasKan && (kanStep || !kanDone) && (
        <div className="naga-sub">
          <div className="sub-head"><b>槓の判断</b><span>実際：{ACTION_NAME[decision.realKan ?? 'skip']}</span></div>
          {rowsOf((t, ti) => {
            const k = decision.kan?.[ti];
            if (!k) return null;
            const ok = bestOf(k) === (decision.realKan ?? 'skip');
            const km = decision.kanMiai?.[ti];
            // Miai の詳しい評価があれば、加槓・打牌それぞれの確率と期待値（E[V]）。第一候補との差は ▲
            const body = km
              ? <span className="kan-evs">{kanChoices(km).map((c) => (
                <span key={c.key} className={`cand ${c.key === km.real ? 'is-real' : ''}`}>
                  {mjaiTile(c.key) != null ? <>打<MTile p={c.key} /></> : ACTION_NAME[c.key] ?? c.key} {pct(c.p)}
                  {c.ev != null && <small className={`kan-ev ${c.loss != null && c.loss < -0.05 ? 'loss' : ''}`}>{c.loss != null && c.loss < -0.05 ? evLossText(c.loss) : evText(c.ev)}</small>}
                </span>
              ))}</span>
              : <span>{opts(k).map(([a, p]) => `${ACTION_NAME[a] ?? a} ${pct(p)}`).join('・')}</span>;
            return <div key={ti} className={`naga-row sub ${ti === type ? 'base' : ''}`} onClick={() => setType(ti)}><span className="nm">{shortType(t)}</span><span className={`mark ${ok ? 'ok' : 'ng'}`}>{ok ? '一致' : '違う'}</span>{body}<span /></div>;
          })}
          {decision.kanMiai?.some(Boolean) && <small className="quiet loss-note">数字はMiaiの期待値（E[V]、pt）。▲は第一候補より損をする見込み</small>}
        </div>
      )}
      {decision?.others && !frame.end && !kanStep && (
        <OthersRisk ref={riskRef} others={decision.others} actor={decision.seat} names={names}
          hand={[...frame.seats[frame.seat].hand, ...(frame.seats[frame.seat].drawn !== undefined ? [frame.seats[frame.seat].drawn!] : [])]} />
      )}
      {calls.map((c, ci) => (
        <div key={c.seat} className="naga-sub" ref={ci === 0 ? callsRef : undefined}>
          <div className="sub-head"><b>{names[c.seat]}の鳴き判断</b><span>（この<MTile p={c.tile} />に）実際：{ACTION_NAME[c.real] ?? c.real}</span></div>
          {rowsOf((t, ti) => {
            const o = c.opts[ti];
            if (!o) return null;
            const ok = !callMiss(c, ti);
            const l = c.loss?.[ti];
            return <div key={ti} className={`naga-row sub ${ti === type ? 'base' : ''}`} onClick={() => setType(ti)}><span className="nm">{shortType(t)}</span><Verdict ok={ok} bad={l?.bad} label="違う" /><span>{opts(o).map(([a, p]) => `${ACTION_NAME[a] ?? a} ${pct(p)}`).join('・')}</span>{l && !ok && lossText(l.pt) ? <span className="rp" title={`予測損失（${naga.kyoku.lossUnit?.[ti] ?? 'pt'}）`}><small className="loss">{lossText(l.pt)}</small></span> : <span />}</div>;
          })}
        </div>
      ))}
      </>}
      </div>
    </div>
  );
}

/**
 * AIの並べ替え。行をつかんで上下に動かす（指でもマウスでも）。上下の矢印でも1つずつ動かせる。
 * つかんでいる間はほかの行がよけて、離したところに入る
 */
function AiOrderList({ names, onMove }: { names: string[]; onMove: (from: number, to: number) => void }) {
  const [drag, setDrag] = useState<{ from: number; y0: number; dy: number; h: number; id: number } | null>(null);
  const to = drag ? dropIndex(drag.from, drag.dy, drag.h, names.length) : -1;
  const start = (from: number, e: ReactPointerEvent<HTMLLIElement>) => {
    if ((e.target as HTMLElement).closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const li = e.currentTarget;
    li.setPointerCapture(e.pointerId);
    // 行の高さ＋行の間（gap）。2行目との差で測る
    const next = li.parentElement?.children[1] as HTMLElement | undefined;
    const first = li.parentElement?.children[0] as HTMLElement | undefined;
    const h = next && first ? next.offsetTop - first.offsetTop : li.offsetHeight;
    setDrag({ from, y0: e.clientY, dy: 0, h, id: e.pointerId });
  };
  const moveP = (e: ReactPointerEvent<HTMLLIElement>) => {
    if (drag && e.pointerId === drag.id) setDrag({ ...drag, dy: e.clientY - drag.y0 });
  };
  const end = (e: ReactPointerEvent<HTMLLIElement>) => {
    if (!drag || e.pointerId !== drag.id) return;
    if (to !== drag.from) onMove(drag.from, to);
    setDrag(null);
  };
  const shift = (pos: number) => {
    if (!drag || pos === drag.from) return 0;
    if (drag.from < to && pos > drag.from && pos <= to) return -drag.h;
    if (drag.from > to && pos >= to && pos < drag.from) return drag.h;
    return 0;
  };
  return (
    <>
      <p className="ai-order-hint quiet">行をつかんで上下に動かすと、並び順が変わります</p>
      <ol className={`ai-order ${drag ? 'dragging' : ''}`}>
        {names.map((n, pos) => (
          <li key={n} className={drag?.from === pos ? 'held' : ''}
            style={{ transform: `translateY(${drag?.from === pos ? drag.dy : shift(pos)}px)` }}
            onPointerDown={(e) => start(pos, e)} onPointerMove={moveP} onPointerUp={end} onPointerCancel={() => setDrag(null)}>
            <span className="grip" aria-hidden="true"><IconGrip /></span>
            <span className="no">{pos + 1}</span>
            <span className="nm">{aiName(n)}</span>
            <button onClick={() => onMove(pos, pos - 1)} disabled={pos === 0} aria-label={`${aiName(n)}を上へ`}><IconUp /></button>
            <button onClick={() => onMove(pos, pos + 1)} disabled={pos === names.length - 1} aria-label={`${aiName(n)}を下へ`}><IconDown /></button>
          </li>
        ))}
      </ol>
    </>
  );
}

const REL = ['', '下家', '対面', '上家'];
/** 打牌する家から見た、ほかの家の聴牌率と、手牌の放銃の危険度が高い牌（NAGAの見積もり。下家・対面・上家の順） */
function OthersRisk({ ref, others, actor, names, hand }: { ref?: Ref<HTMLDivElement>; others: NagaOther[]; actor: number; names: string[]; hand: number[] }) {
  const rel = (o: NagaOther) => (o.seat - actor + 4) % 4;
  return (
    <div className="naga-sub naga-risk" ref={ref}>
      <div className="sub-head"><b>他家の聴牌率・放銃の危険度</b><span className="quiet">{names[actor]}から見た見積もり</span></div>
      {[...others].sort((a, b) => rel(a) - rel(b)).map((o) => {
        const risky = riskyTiles(o, hand);
        return (
          <div key={o.seat} className="risk-row">
            <span className="who"><small>{REL[rel(o)]}</small>{names[o.seat]}</span>
            <span className={`tp ${(o.tenpai ?? 0) >= 0.5 ? 'hot' : ''}`}><i style={{ width: `${Math.round((o.tenpai ?? 0) * 100)}%` }} /><b>{pct(o.tenpai)}</b></span>
            <span className="risky">
              {risky.length ? risky.map((r) => <span key={r.tile} className="cand" title="放銃の危険度"><Tile t={r.tile} cls="sm" />{pct(r.p)}</span>) : <span className="quiet">―</span>}
            </span>
          </div>
        );
      })}
      <small className="quiet loss-note">聴牌率＝その家が聴牌している確率。右の牌は手牌のうち、その家への放銃の危険度（{others[0]?.by ?? 'NAGA'}の見積もり）が高い順</small>
    </div>
  );
}

/** 半荘に出てくるAI（タイプ）を、局の順に重ならないよう並べる */
function allTypes(d: Loaded) {
  const out: string[] = [];
  for (const r of [...d.gameRounds].sort((a, b) => a.kyoku - b.kyoku || a.honba - b.honba)) for (const t of d.ai[r.id]?.types ?? []) if (!out.includes(t)) out.push(t);
  return out;
}

/** AI（タイプ）ごとの一致率・悪手率。この局とこの半荘を並べる */
/** 局の難しさ。自分を選んでいればその家、全員ならそれぞれの家 */
function DifficultyLine({ list, seat, names, dealer }: { list: (Difficulty | null)[]; seat: number | 'all'; names: string[]; dealer: number }) {
  const seats = (seat === 'all' ? list : [list[seat]]).filter((x): x is Difficulty => !!x);
  if (!seats.length) return null;
  const who = (s: number) => `${WIND[(s - dealer + 4) % 4]} ${names[s]}`;
  return (
    <p className="rv-difficulty small" aria-label="局の難しさ">
      <span className="quiet">難しさ</span>
      {seats.map((d) => (
        <span key={d.seat} className="rv-diff-item" title={`AIの1番手が割れた打牌 ${d.split} / ${d.n}`}>
          {seat === 'all' && <span className="quiet">{who(d.seat)}</span>}
          <b className="rv-stars" aria-label={`星${d.level}つ`}>{stars(d.level)}</b>
          <span className="quiet">勝負所 {d.split}/{d.n}</span>
        </span>
      ))}
    </p>
  );
}

function AiStats({ types, round, game, who }: { types: string[]; round: MatchStat[]; game: MatchStat[]; who: string }) {
  const cell = (s: MatchStat | undefined, k: 'match' | 'bad') => (s && s.n
    ? <td className={k}><b>{Math.round((s[k] / s.n) * 100)}%</b><small>{s[k]}/{s.n}</small></td>
    : <td className="quiet">―</td>);
  return (
    <div className="card ai-stats">
      <div className="sub-head"><b>AIごとの一致率・悪手率</b><small className="quiet">{who}の打牌・立直・槓・鳴きの判断</small></div>
      <table>
        <thead>
          <tr><th rowSpan={2}>AI</th><th colSpan={2}>この局</th><th colSpan={2}>この半荘</th></tr>
          <tr><th>一致</th><th>悪手</th><th>一致</th><th>悪手</th></tr>
        </thead>
        <tbody>
          {types.map((t) => {
            const r = round.find((x) => x.type === t);
            const g = game.find((x) => x.type === t);
            return <tr key={t}><th>{shortType(t)}</th>{cell(r, 'match')}{cell(r, 'bad')}{cell(g, 'match')}{cell(g, 'bad')}</tr>;
          })}
        </tbody>
      </table>
      {types.some((t) => game.find((x) => x.type === t)?.lossN) && (
        <small className="quiet loss-avg">平均予測損失（この半荘・1判断あたり）：{types.map((t) => { const g = game.find((x) => x.type === t); return g?.lossN ? `${shortType(t)} ${(g.lossPt! / g.lossN).toFixed(2)}${g.unit ?? 'pt'}` : null; }).filter(Boolean).join('・')}</small>
      )}
      <small className="quiet">一致＝AIがいちばん高く評価した手と同じ。悪手＝NAGAの損失の見積もりがある判断は「損失悪手」（予測損失が大きく、その予測が確かな手）、Miaiはサイトと同じで実際の手をMiaiが選ぶ割合が{Math.round(MIAI_BAD_P * 100)}%未満、ほかは実際の手をAIが選ぶ割合が{Math.round(BAD_P * 100)}%未満。解析していない家・局は数えません</small>
    </div>
  );
}

function endTitle(f: ReplayFrame, names: string[]) {
  const e = f.end!;
  if (e.kind === 'ryukyoku') return `流局（${e.points}）`;
  return e.kind === 'tsumo' ? `${names[e.winner!]}のツモ和了` : `${names[e.winner!]}のロン和了（${names[e.from!]}から）`;
}

function PositionNotes({ roundId, seat, discardIndex, position, comments, members, meId, meName, onChanged, title }: {
  roundId: string; seat: number | null; discardIndex: number | null; position: Position | undefined; comments: Comment[];
  members: Record<string, string>; meId: string; meName: string; onChanged: () => void; title: string;
}) {
  const isRound = seat === null;
  const mine = comments.filter((c) => (isRound ? c.position_id === null : position && c.position_id === position.id));
  const [conclusion, setConclusion] = useState(position?.conclusion ?? '');
  const [body, setBody] = useState('');
  const [speaker, setSpeaker] = useState(meName);
  const [tags, setTags] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [msg, setMsg] = useState('');
  const { confirm, isArmed } = useConfirm();
  useEffect(() => { setConclusion(position?.conclusion ?? ''); }, [position?.conclusion]);

  /** 局面の行を用意する（なければ作る。同時に作られても1行にまとまる） */
  async function ensurePosition(): Promise<string | null> {
    if (isRound) return null;
    if (position) return position.id;
    const { data, error } = await supabase.from('study_positions')
      .upsert({ round_id: roundId, seat, discard_index: discardIndex }, { onConflict: 'round_id,seat,discard_index' })
      .select('id').single();
    if (error) throw error;
    return data.id as string;
  }
  async function saveConclusion() {
    try {
      const pid = await ensurePosition();
      const { error } = await supabase.from('study_positions').update({ conclusion: conclusion.trim(), conclusion_by: meId }).eq('id', pid!);
      if (error) throw error;
      setMsg('結論を保存しました'); onChanged();
    } catch (e) { setMsg(errorText(e)); }
  }
  async function add(e: FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    try {
      const pid = await ensurePosition();
      const { error } = await supabase.from('study_comments').insert({ round_id: roundId, position_id: pid, speaker: speaker.trim(), body: body.trim(), tags });
      if (error) throw error;
      setBody(''); setTags([]); setMsg(''); onChanged();
    } catch (e2) { setMsg(errorText(e2)); }
  }
  /** この局面（または局全体）を、次の勉強会までの宿題にする */
  async function toHomework() {
    try {
      const { data, error } = await supabase.from('study_sessions').select('*');
      if (error) throw error;
      const target = targetSession(data as StudySession[]);
      await addHomework({ title: `${title}を考えてくる`, tag: '', due_on: target && target.held_on >= new Date().toISOString().slice(0, 10) ? target.held_on : null,
        session_id: target?.id ?? null, round_id: roundId, position_key: isRound ? null : posKey(seat!, discardIndex!) });
      setMsg('宿題に足しました（宿題のページで見られます）');
    } catch (e) { setMsg(errorText(e)); }
  }
  async function saveEdit(c: Comment) {
    const { error } = await supabase.from('study_comments').update({ body: editBody.trim() }).eq('id', c.id);
    if (error) return setMsg(errorText(error));
    setEditing(null); onChanged();
  }
  async function remove(c: Comment) {
    if (!confirm(c.id)) return;
    const { error } = await supabase.from('study_comments').delete().eq('id', c.id);
    if (error) return setMsg(errorText(error));
    onChanged();
  }

  return (
    <section className="card stack notes">
      <div className="row between notes-head"><h3>{title}</h3><button className="small-btn" onClick={toHomework}>宿題にする</button></div>
      {!isRound && (
        <div className="conclusion stack">
          <label>結論（この局面で何を切るべきだったか など）<textarea rows={2} value={conclusion} onChange={(e) => setConclusion(e.target.value)} /></label>
          <div className="row between">
            <small className="quiet">{position?.conclusion ? `${members[position.conclusion_by ?? ''] ?? '誰か'}が記入` : 'まだ結論はありません'}</small>
            <button onClick={saveConclusion} disabled={conclusion.trim() === (position?.conclusion ?? '')}>結論を保存</button>
          </div>
        </div>
      )}
      {mine.length > 0 && (
        <ul className="comments">
          {mine.map((c) => (
            <li key={c.id}>
              <div className="row between">
                <b>{c.speaker || members[c.author_id] || '名無し'}</b>
                <small className="quiet">{c.speaker && c.speaker !== members[c.author_id] ? `${members[c.author_id] ?? ''}が記録・` : ''}{new Date(c.created_at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</small>
              </div>
              {editing === c.id
                ? <div className="stack"><textarea rows={2} value={editBody} onChange={(e) => setEditBody(e.target.value)} /><div className="row"><button onClick={() => saveEdit(c)}>保存</button><button onClick={() => setEditing(null)}>やめる</button></div></div>
                : <p>{c.body}</p>}
              <div className="row between">
                <span>{c.tags.map((t) => <span key={t} className="tag">{t}</span>)}</span>
                {c.author_id === meId && editing !== c.id && (
                  <span className="row">
                    <button className="link" onClick={() => { setEditing(c.id); setEditBody(c.body); }}>編集</button>
                    <button className="link danger" onClick={() => remove(c)}>{isArmed(c.id) ? '本当に削除' : '削除'}</button>
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <form className="stack" onSubmit={add}>
        <textarea rows={2} placeholder={isRound ? 'この局全体へのコメント' : 'この局面へのコメント'} value={body} onChange={(e) => setBody(e.target.value)} />
        <div className="chips">
          {TAGS.map((t) => (
            <button type="button" key={t} className={`chip ${tags.includes(t) ? 'on' : ''}`} onClick={() => setTags((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]))}>{t}</button>
          ))}
        </div>
        <div className="row">
          <label className="grow">発言者<input value={speaker} onChange={(e) => setSpeaker(e.target.value)} /></label>
          <button className="primary" disabled={!body.trim()}>コメントする</button>
        </div>
      </form>
      {msg && <p className="small">{msg}</p>}
    </section>
  );
}

/** 振り返りの選び方（席は名前で覚える） */
type Look = 'list' | 'miai';
type Prefs = { seat?: string; view?: string; type?: string; order?: string[]; look?: Look };
/** タイプの番号を、名前の並び順（order）に並べる。order に無いタイプは元の順で後ろに */
function orderIdx(types: string[], order: string[]): number[] {
  const rank = (t: string) => { const i = order.indexOf(t); return i < 0 ? order.length : i; };
  return types.map((_, i) => i).sort((a, b) => rank(types[a]) - rank(types[b]) || a - b);
}
const sortTypes = (types: string[], order: string[]) => orderIdx(types, order).map((i) => types[i]);
const PREFS = 'review:prefs';
function loadPrefs(): Prefs {
  try { return JSON.parse(localStorage.getItem(PREFS) ?? '{}') as Prefs; } catch { return {}; }
}
function savePrefs(p: Prefs) {
  try { localStorage.setItem(PREFS, JSON.stringify({ ...loadPrefs(), ...p })); } catch { /* 保存できなくても動く */ }
}
/** 評価の一覧で、タイプ名を2行に収まる形にする（「Miai（ラス回避）」→「Miai ラス回避」） */
function shortType(t: string) {
  return aiName(t).replace(/（(.+)）/, ' $1');
}
