// 半荘の終わりの「対局のまとめ」（NAGAのレポート画面のまとめに寄せた画面）。振り返り画面の上に重ねて開く
import { aiName } from '../lib/aiName';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TenhouJson } from '../core/tenhou';
import { gameDifficulty, stars, type Difficulty, type GameDifficulty } from '../lib/difficulty';
import { aiSummary, analyzedSeats, gameResult, type AiSummary, type GameResult } from '../lib/gameSummary';
import { errorText, supabase } from '../lib/supabase';
import type { StoredNaga } from './Reviews';

type R = { id: string; kyoku: number; honba: number };
const REL = ['自家', '下家', '対面', '上家'];
const LINE = ['var(--accent)', 'var(--sub)', '#f472b6', '#94a3b8'];

export function GameSummary({ rounds, ai, me, types, initialType, initialSeat, onClose, onStart, onReview }: {
  rounds: R[];
  /** sites：その局をかけたAI（NAGA・極雀・Miai・epsilon）。2つ以上なら難しさを出す */
  ai: Record<string, (StoredNaga & { sites?: string[] }) | null>;
  /** 視点の家（入力した人の席） */
  me: number;
  /** AI（タイプ）の名前（並べたい順） */
  types: string[];
  initialType: string | undefined;
  initialSeat: number | null;
  onClose: () => void;
  onStart: () => void;
  /** 指摘（AIと違う・悪手）を最初から見ていく */
  onReview: (seat: number, type: string) => void;
}) {
  const [result, setResult] = useState<GameResult | null>(null);
  const [err, setErr] = useState('');
  const ids = rounds.map((r) => r.id).join(',');
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await supabase.from('study_rounds').select('id, tenhou_json').in('id', ids.split(','));
      if (cancelled) return;
      if (res.error) return setErr(errorText(res.error));
      const jsons = (res.data ?? []).map((x) => x.tenhou_json as TenhouJson | null).filter((x): x is TenhouJson => !!x);
      setResult(gameResult(jsons));
    })();
    return () => { cancelled = true; };
  }, [ids]);
  // 閉じる：Esc でも
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const list = useMemo(() => Object.values(ai).filter((x): x is StoredNaga => !!x), [ai]);
  const [type, setType] = useState(() => (initialType && types.includes(initialType) ? initialType : types[0]));
  const seats = useMemo(() => {
    const s = type ? analyzedSeats(list, type) : [];
    return s.length ? s : [me];
  }, [list, type, me]);
  const [tab, setTab] = useState<number | 'all'>(() => initialSeat ?? me);
  const seat = tab === 'all' ? null : seats.includes(tab) ? tab : seats.includes(me) ? me : seats[0];
  // 半荘全体の難しさ（2つ以上のAIにかけた局だけで数える）
  const diff = useMemo(() => gameDifficulty(rounds.map((r) => ai[r.id])), [rounds, ai]);
  const stats = useMemo(() => [0, 1, 2, 3].map((s) => aiSummary(list, s)), [list]);
  const statOf = (s: number, t = type) => stats[s].find((x) => x.type === t);
  const names = result?.names ?? [];
  const nameOf = (s: number) => names[s] || ['東家', '南家', '西家', '北家'][s];
  const [chart, setChart] = useState<'score' | 'type'>('score');
  // 選んでいる家のタブが横にはみ出ていたら見えるところへ
  const seatTabs = useRef<HTMLDivElement>(null);
  useEffect(() => { seatTabs.current?.querySelector<HTMLElement>('button.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [seat, tab, result]);

  return (
    <div className="gs-overlay" role="dialog" aria-modal="true" aria-label="対局のまとめ">
      <div className="gs">
        <div className="gs-head">
          <h2>対局のまとめ{result && !result.finished && <small className="quiet">（途中まで）</small>}</h2>
          <button className="gs-x" onClick={onClose} aria-label="閉じる">×</button>
        </div>
        {err && <p className="bad">{err}</p>}
        {diff?.all && <GameDiffLine d={diff} />}
        {types.length > 0 && (
          <div className="gs-tabs ai" role="tablist">
            {types.map((t) => <button key={t} role="tab" aria-selected={t === type} className={t === type ? 'on' : ''} onClick={() => setType(t)}>{aiName(t)}</button>)}
          </div>
        )}
        <div className="gs-tabs seat" role="tablist" ref={seatTabs}>
          {[...seats].sort((a, b) => (result ? result.rank[a] - result.rank[b] : a - b)).map((s) => (
            <button key={s} role="tab" aria-selected={seat === s} className={seat === s ? 'on' : ''} onClick={() => setTab(s)}>
              {result && <span className="num">{result.rank[s]}位</span>} {nameOf(s)}{s === me && <em>視点</em>}
            </button>
          ))}
          <button role="tab" aria-selected={tab === 'all'} className={tab === 'all' ? 'on' : ''} onClick={() => setTab('all')}>4人の比較</button>
        </div>

        {seat != null ? (
          <PlayerCard seat={seat} me={me} name={nameOf(seat)} result={result} s={statOf(seat)} diff={diff?.seats[seat] ?? null} />
        ) : (
          <Compare result={result} me={me} nameOf={nameOf} statOf={statOf} diff={diff} />
        )}

        <div className="gs-tabs chart" role="tablist">
          <button role="tab" aria-selected={chart === 'score'} className={chart === 'score' ? 'on' : ''} onClick={() => setChart('score')}>点数の推移</button>
          <button role="tab" aria-selected={chart === 'type'} className={chart === 'type' ? 'on' : ''} onClick={() => setChart('type')}>タイプ別の類似度</button>
        </div>
        {chart === 'score'
          ? (result ? <ScoreChart result={result} nameOf={nameOf} me={me} /> : <p className="quiet small">読み込み中…</p>)
          : <TypeBars rows={types.map((t) => ({ t, v: statOf(seat ?? me, t)?.similarity ?? null }))} cur={type} />}

        <div className="gs-acts">
          <button onClick={onStart}>最初から見る</button>
          <button className="sub" onClick={() => onReview(seat ?? me, type)} disabled={!type}>指摘を復習する</button>
          <button className="primary" onClick={onClose}>閉じる</button>
        </div>
      </div>
    </div>
  );
}

const fmt = (v: number | null | undefined, suf = '', d = 1) => (v == null ? '―' : `${v.toFixed(d)}${suf}`);
const signed = (v: number | null | undefined) => (v == null ? '―' : `${v > 0 ? '+' : ''}${v.toFixed(1)}`);
const ptUnit = (u: string | null | undefined) => (u && u !== '段位pt' ? u.replace(/（.*）/, '') : 'pt');

/** 半荘全体の難しさ（4人の打牌をまとめて） */
function GameDiffLine({ d }: { d: GameDifficulty }) {
  const a = d.all!;
  return (
    <p className="rv-difficulty gs-diff small" aria-label="半荘の難しさ" title={`AIの1番手が割れた打牌 ${a.split} / ${a.n}`}>
      <span className="quiet">この半荘の難しさ</span>
      <b className="rv-stars" aria-label={`星${a.level}つ`}>{stars(a.level)}</b>
      <span className="quiet">勝負所 {a.split}/{a.n}{d.kyoku < d.total && `・2つ以上のAIにかけた${d.kyoku}局で数えています`}</span>
    </p>
  );
}

function PlayerCard({ seat, me, name, result, s, diff }: { seat: number; me: number; name: string; result: GameResult | null; s: AiSummary | undefined; diff: Difficulty | null }) {
  const g = result?.seats[seat];
  const uo = result?.umaoka[seat];
  const u = ptUnit(s?.unit);
  const ev = s?.lossBadRate != null;
  return (
    <div className="gs-card">
      <div className="gs-who">
        {result && <div className="gs-rank num">{result.rank[seat]}<small>位</small></div>}
        <div className="gs-name">
          <b>{name}</b>
          <span className="quiet">{REL[(seat - me + 4) % 4]}{result && <>・<span className="num">{result.final[seat].toLocaleString()}</span>点</>}{uo != null && <>・ウマオカ込 <span className={`num ${uo < 0 ? 'bad' : 'good'}`}>{signed(uo)}</span></>}</span>
        </div>
      </div>
      <div className="gs-main">
        <div className="gs-badge"><small>類似度</small><b className="num">{fmt(s?.similarity)}</b></div>
        <dl className="gs-stats">
          <div><dt>一致率</dt><dd className="num">{fmt(s?.accuracy, '%')}</dd></div>
          {ev ? (
            <>
              <div><dt>損失悪手率</dt><dd className="num">{fmt(s?.lossBadRate, '%')}</dd></div>
              <div><dt>平均悪手確信度</dt><dd className="num">{fmt(s?.meanBadConf, '%')}</dd></div>
              <div><dt>累計予測損失</dt><dd className="num">{fmt(s?.totalLoss, u)}</dd></div>
              <div><dt>予測損失／判断</dt><dd className="num">{fmt(s?.lossPerDecision, u, 2)}</dd></div>
              <div className="dim"><dt>類似度（素）</dt><dd className="num">{fmt(s?.similarityRaw)}</dd></div>
              <div className="dim"><dt>打牌推奨度悪手率</dt><dd className="num">{fmt(s?.recBadRate, '%')}</dd></div>
            </>
          ) : (
            // 損失の見積もりの無いAI（Miai・極雀・epsilon、前の版のNAGA）：悪手は「実際の打牌の評価が5%未満」。Miai だけはサイトと同じ1%未満
            <div><dt>悪手率</dt><dd className="num">{fmt(s?.recBadRate, '%')}</dd></div>
          )}
        </dl>
      </div>
      {g && (
        <div className="gs-tiles">
          <div><small>和了</small><b className="num">{g.horaCount}回{g.horaCount > 0 && `・${g.horaPoint.toLocaleString()}点`}</b></div>
          <div><small>放銃</small><b className="num">{g.hojuCount}回{g.hojuCount > 0 && `・${g.hojuPoint.toLocaleString()}点`}</b></div>
          <div><small>立直</small><b className="num">{g.riichi}回</b></div>
          <div><small>副露した局</small><b className="num">{g.huroKyoku}局</b></div>
          <div><small>打牌選択</small><b className="num">{s?.n ?? g.discards}回</b></div>
        </div>
      )}
      {diff && (
        <p className="rv-difficulty gs-diff small" aria-label="この家の難しさ" title={`AIの1番手が割れた打牌 ${diff.split} / ${diff.n}`}>
          <span className="quiet">この家の難しさ</span>
          <b className="rv-stars" aria-label={`星${diff.level}つ`}>{stars(diff.level)}</b>
          <span className="quiet">勝負所 {diff.split}/{diff.n}</span>
        </p>
      )}
      {s && s.n === 0 && <p className="quiet small">このAIはこの家の打牌を解析していません</p>}
    </div>
  );
}

function Compare({ result, me, nameOf, statOf, diff }: { result: GameResult | null; me: number; nameOf: (s: number) => string; statOf: (s: number) => AiSummary | undefined; diff: GameDifficulty | null }) {
  const seats = [0, 1, 2, 3].sort((a, b) => (result ? result.rank[a] - result.rank[b] : a - b));
  // 損失の見積もりの無いAIでは、損失の列を出さず「悪手率」だけにする
  const ev = seats.some((s) => statOf(s)?.lossBadRate != null);
  return (
    <div className="gs-compare">
      <table>
        <thead>
          <tr><th className="pl">プレイヤー</th><th>順位</th><th>ウマオカ込</th>{diff && <th>難しさ</th>}<th className="hi">類似度</th><th>一致率</th>{ev ? <><th>損失悪手率</th><th>累計予測損失</th><th>平均悪手確信度</th><th>類似度（素）</th><th>打牌推奨度悪手率</th></> : <th>悪手率</th>}</tr>
        </thead>
        <tbody>
          {seats.map((s) => {
            const x = statOf(s);
            const has = !!x && x.n > 0;
            const uo = result?.umaoka[s];
            return (
              <tr key={s} className={s === me ? 'me' : ''}>
                <td className="pl"><b>{nameOf(s)}</b><small className="quiet">{REL[(s - me + 4) % 4]}</small></td>
                <td className="num rk">{result?.rank[s] ?? '―'}</td>
                <td className={`num ${uo != null && uo < 0 ? 'bad' : 'good'}`}>{signed(uo)}</td>
                {diff && <td className="rv-stars" title={diff.seats[s] ? `勝負所 ${diff.seats[s]!.split}/${diff.seats[s]!.n}` : undefined}>{diff.seats[s] ? stars(diff.seats[s]!.level) : '―'}</td>}
                <td className="num hi">{has ? fmt(x!.similarity) : '―'}</td>
                <td className="num">{has ? fmt(x!.accuracy, '%') : '―'}</td>
                {ev ? (
                  <>
                    <td className="num">{has ? fmt(x!.lossBadRate, '%') : '―'}</td>
                    <td className="num">{has ? fmt(x!.totalLoss, ptUnit(x!.unit)) : '―'}</td>
                    <td className="num">{has ? fmt(x!.meanBadConf, '%') : '―'}</td>
                    <td className="num dim">{has ? fmt(x!.similarityRaw) : '―'}</td>
                    <td className="num dim">{has ? fmt(x!.recBadRate, '%') : '―'}</td>
                  </>
                ) : <td className="num">{has ? fmt(x!.recBadRate, '%') : '―'}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 点数の推移（局の始まりごとの持ち点の折れ線） */
function ScoreChart({ result, nameOf, me }: { result: GameResult; nameOf: (s: number) => string; me: number }) {
  const pts = result.timeline;
  const W = 340, H = 180, L = 40, R = 8, T = 10, B = 22;
  const all = pts.flatMap((p) => p.scores);
  const lo = Math.min(0, Math.floor(Math.min(...all) / 10000) * 10000);
  const hi = Math.max(50000, Math.ceil(Math.max(...all) / 10000) * 10000);
  const x = (i: number) => L + (pts.length > 1 ? (i / (pts.length - 1)) * (W - L - R) : 0);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const grid = Array.from({ length: (hi - lo) / 10000 + 1 }, (_, i) => lo + i * 10000);
  const every = Math.ceil(pts.length / 6);
  return (
    <div className="gs-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="点数の推移">
        {grid.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className={v === 25000 ? 'base' : 'grid'} />
            <text x={L - 4} y={y(v) + 3} textAnchor="end">{v / 1000}k</text>
          </g>
        ))}
        {pts.map((p, i) => (i % every === 0 || i === pts.length - 1) && <text key={i} x={x(i)} y={H - 6} textAnchor="middle">{p.label}</text>)}
        {[0, 1, 2, 3].map((s) => (
          <polyline key={s} fill="none" stroke={LINE[s]} strokeWidth={s === me ? 2.6 : 1.6} strokeLinejoin="round"
            points={pts.map((p, i) => `${x(i)},${y(p.scores[s])}`).join(' ')} />
        ))}
      </svg>
      <ul className="gs-legend">
        {[0, 1, 2, 3].sort((a, b) => result.rank[a] - result.rank[b]).map((s) => (
          <li key={s}><i style={{ background: LINE[s] }} />{nameOf(s)} <span className="num">{result.final[s].toLocaleString()}</span></li>
        ))}
      </ul>
    </div>
  );
}

/** タイプ別の類似度（横棒。60〜100 で描き、90 に線） */
function TypeBars({ rows, cur }: { rows: { t: string; v: number | null }[]; cur: string }) {
  const MIN = 60;
  const w = (v: number) => `${Math.max(2, ((Math.max(MIN, v) - MIN) / (100 - MIN)) * 100)}%`;
  return (
    <div className="gs-bars">
      {rows.map(({ t, v }) => (
        <div key={t} className={`gs-bar ${t === cur ? 'on' : ''}`}>
          <span className="nm">{aiName(t)}</span>
          <span className="track">{v != null && <i style={{ width: w(v) }} />}<b className="line" style={{ left: w(90) }} /></span>
          <span className="num v">{v == null ? '―' : v.toFixed(1)}</span>
        </div>
      ))}
      <div className="gs-bar axis"><span /><span className="track"><small style={{ left: w(90) }}>90</small></span><span /></div>
    </div>
  );
}
