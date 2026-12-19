// 検討ノート：迷った2つの打牌を、AIの評価と簡易シミュレーション（局収支・半荘の着順）で比べ、
// 自分の考えを書いて Claude のアプリで相談する（文をコピーして貼る）。手牌や点数を「もしも」で変えて試算し直せる
import { useEffect, useMemo, useState } from 'react';
import type { ReplayFrame } from '../core/replay';
import { kindOf, type RoundSetup, type Tile as TileN } from '../core/types';
import { Tile } from '../lib/tiles';
import { mjaiTile, probOf, tileToMjai, type NagaDecision } from '../lib/naga';
import { copyText } from '../lib/data';
import { aiName } from '../lib/aiName';
import { consultPrompt, simulate, situationOf, tileText, type AiEval, type Candidate, type Scope, type SimResult } from '../lib/consider';
import { countsOf, shanten } from '../lib/shanten';

const WIND = ['東', '南', '西', '北'];
/** もしもで入れ替えられる牌（34種と赤五） */
const PALETTE: TileN[] = [
  ...[11, 12, 13, 14, 15, 51, 16, 17, 18, 19],
  ...[21, 22, 23, 24, 25, 52, 26, 27, 28, 29],
  ...[31, 32, 33, 34, 35, 53, 36, 37, 38, 39],
  ...[41, 42, 43, 44, 45, 46, 47],
];
const TRIALS = [200, 500, 1000];

type Props = {
  frame: ReplayFrame;
  setup: RoundSetup;
  names: string[];
  decision: NagaDecision | undefined;
  types: string[];
  lossUnit: (string | null)[] | undefined;
  baseType: number;
  /** ノートに残す（この局面のコメントにする） */
  onSave: (body: string) => Promise<void>;
};

/** 閉じている間は計算しない（局面を送るたびに重くならないように、開いてから中身を作る） */
export function ConsiderCard(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="card consider-card" open={open} onToggle={(e) => { if (e.target === e.currentTarget) setOpen(e.currentTarget.open); }}>
      <summary><b>検討ノート</b> <small className="quiet">迷った2つの打牌を比べて、考えを残す</small></summary>
      {open && <ConsiderNote {...props} />}
    </details>
  );
}

function ConsiderNote({ frame, setup, names, decision, types, lossUnit, baseType, onSave }: Props) {
  const orig = useMemo(() => situationOf(frame, setup), [frame, setup]);
  const [hand, setHand] = useState<TileN[]>(orig.hand);
  const [scores, setScores] = useState<number[]>(orig.scores);
  const sit = useMemo(() => ({ ...orig, hand, scores }), [orig, hand, scores]);
  const handChanged = hand.join() !== orig.hand.join();
  const scoreChanged = scores.join() !== orig.scores.join();

  // 最初の2候補：A＝基準のAIの推奨、B＝実際に切った牌（同じならAIの2番目の候補）
  const initial = useMemo(() => {
    const has = (t: TileN | null | undefined): t is TileN => t != null && orig.hand.some((x) => kindOf(x) === kindOf(t));
    const pred = decision ? mjaiTile(decision.pred[baseType] ?? '') : null;
    const second = decision?.top[baseType]?.map((c) => mjaiTile(c.tile)).find((t) => has(t) && kindOf(t!) !== kindOf(pred ?? 0));
    const aTile = has(pred) ? pred : frame.tile;
    const bTile = kindOf(frame.tile) !== kindOf(aTile) ? frame.tile : has(second) ? second! : orig.hand.find((t) => kindOf(t) !== kindOf(aTile)) ?? aTile;
    const aRiichi = !!decision && (decision.riichi[baseType] ?? 0) >= 0.5 && !orig.riichi;
    return { a: { tile: aTile, riichi: aRiichi }, b: { tile: bTile, riichi: bTile === frame.tile && frame.riichi } };
  }, [decision, baseType, frame, orig]);
  const [a, setA] = useState<Candidate>(initial.a);
  const [b, setB] = useState<Candidate>(initial.b);
  const [mode, setMode] = useState<'a' | 'b' | 'swap'>('b');
  const [swapAt, setSwapAt] = useState<number | null>(null);
  const [scope, setScope] = useState<Scope>(setup.kyoku >= 6 ? 'hanchan' : 'kyoku');
  const [trials, setTrials] = useState(500);
  const [sim, setSim] = useState<{ a: SimResult; b: SimResult; scope: Scope; key: string } | null>(null);
  const [reason, setReason] = useState('');
  const [answer, setAnswer] = useState('');
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState('');

  // 手牌を変えて候補の牌が無くなったら、残っている牌に付け替える
  const inHand = (t: TileN) => hand.some((x) => kindOf(x) === kindOf(t));
  const aOk = inHand(a.tile); const bOk = inHand(b.tile);
  const canRiichi = (c: Candidate) => {
    if (orig.riichi || orig.melds > 0 || scores[orig.seat] < 1000) return false;
    const h = [...hand]; const i = h.findIndex((x) => kindOf(x) === kindOf(c.tile)); if (i < 0) return false;
    h.splice(i, 1);
    return shanten(countsOf(h), 0) === 0;
  };

  // 試算（候補・局面・範囲が変わったら少し待ってやり直す。同じ乱数で2つを打ち分ける）
  const simKey = `${hand.join()}|${scores.join()}|${a.tile}${a.riichi}|${b.tile}${b.riichi}|${scope}|${trials}`;
  useEffect(() => {
    if (!aOk || !bOk) return;
    const id = setTimeout(() => {
      const ra = simulate(sit, { ...a, riichi: a.riichi && canRiichi(a) }, { trials, scope, seed: 7 });
      const rb = simulate(sit, { ...b, riichi: b.riichi && canRiichi(b) }, { trials, scope, seed: 7 });
      setSim({ a: ra, b: rb, scope, key: simKey });
    }, 120);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [simKey]);
  const simNow = sim && sim.key === simKey ? sim : null;

  const ai: AiEval[] = decision && !handChanged ? types.map((t, ti) => {
    const loss = (x: TileN) => decision.lossDist?.[ti]?.[tileToMjai(x)] ?? null;
    return { type: t, a: probOf(decision, ti, a.tile), b: probOf(decision, ti, b.tile), lossA: loss(a.tile), lossB: loss(b.tile), unit: lossUnit?.[ti] ?? null };
  }).filter((e) => e.a != null || e.b != null) : [];

  const changedText = [
    handChanged ? `手牌を${handDiff(orig.hand, hand)}` : '',
    scoreChanged ? `点数を ${scores.map((v, i) => `${names[i]} ${v}`).join('・')} に` : '',
  ].filter(Boolean).join('、');
  const prompt = () => consultPrompt({ sit, names, a: { ...a, riichi: a.riichi && canRiichi(a) }, b: { ...b, riichi: b.riichi && canRiichi(b) }, ai, sim: simNow, reason, changed: changedText });

  const tapHand = (t: TileN, i: number) => {
    if (mode === 'swap') { setSwapAt(swapAt === i ? null : i); return; }
    const c = { tile: t, riichi: false };
    if (mode === 'a') { setA(c); setMode('b'); } else setB(c);
  };
  const swapTo = (t: TileN) => {
    if (swapAt == null) return;
    const h = [...hand];
    const old = h[swapAt];
    h[swapAt] = t;
    setHand(h);
    // 候補の牌を入れ替えたら、新しい牌を候補に
    if (kindOf(old) === kindOf(a.tile) && !h.some((x) => kindOf(x) === kindOf(a.tile))) setA({ tile: t, riichi: false });
    if (kindOf(old) === kindOf(b.tile) && !h.some((x) => kindOf(x) === kindOf(b.tile))) setB({ tile: t, riichi: false });
    setSwapAt(null);
  };
  const reset = () => { setHand(orig.hand); setScores(orig.scores); setA(initial.a); setB(initial.b); setSwapAt(null); };

  async function save() {
    const lines = [`【検討ノート】A ${tileText(a.tile)}${a.riichi ? '立直' : ''} ／ B ${tileText(b.tile)}${b.riichi ? '立直' : ''}`];
    if (changedText) lines.push(`もしも：${changedText}`);
    if (ai.length) lines.push(`AI：${ai.map((e) => `${e.type} A${pctS(e.a)}・B${pctS(e.b)}`).join('／')}`);
    if (simNow) lines.push(`試算（${simNow.a.trials}回・${simNow.scope === 'hanchan' ? '半荘' : '局'}）：局収支 A ${signed(simNow.a.delta)}・B ${signed(simNow.b.delta)}${simNow.a.avgRank ? `／平均着順 A ${simNow.a.avgRank.toFixed(2)}・B ${simNow.b.avgRank!.toFixed(2)}` : ''}`);
    if (reason.trim()) lines.push(`考え：${reason.trim()}`);
    if (answer.trim()) lines.push(`AIへの相談：\n${answer.trim()}`);
    try { await onSave(lines.join('\n')); setSaved('この局面のノートに残しました'); } catch (e) { setSaved((e as Error).message); }
  }

  const wind = (s: number) => WIND[(s - (setup.kyoku % 4) + 4) % 4];
  return (
    <div className="consider stack">
      <p className="quiet small">迷った2つの打牌を選ぶと、AIの評価と簡易シミュレーションで比べます。考えを書いて、Claude のアプリに貼る相談の文も作れます。</p>

      <div className="cn-pick">
        <div className="cn-modes" role="radiogroup" aria-label="手牌をタップしたとき">
          <button className={`chip ${mode === 'a' ? 'on' : ''}`} onClick={() => setMode('a')} aria-pressed={mode === 'a'}>Aを選ぶ</button>
          <button className={`chip ${mode === 'b' ? 'on' : ''}`} onClick={() => setMode('b')} aria-pressed={mode === 'b'}>Bを選ぶ</button>
          <button className={`chip ${mode === 'swap' ? 'on' : ''}`} onClick={() => { setMode('swap'); setSwapAt(null); }} aria-pressed={mode === 'swap'}>もしも：牌を入れ替える</button>
        </div>
        <div className="cn-hand" aria-label="手牌">
          {hand.map((t, i) => {
            const isA = kindOf(t) === kindOf(a.tile) && hand.findIndex((x) => kindOf(x) === kindOf(a.tile)) === i;
            const isB = kindOf(t) === kindOf(b.tile) && hand.findIndex((x) => kindOf(x) === kindOf(b.tile)) === i;
            const p = decision && !handChanged ? probOf(decision, baseType, t) : null;
            return (
              <button key={i} className={`cn-t ${i === hand.length - 1 && frame.seats[frame.seat].drawn !== undefined ? 'drawn' : ''} ${swapAt === i ? 'swap' : ''}`} onClick={() => tapHand(t, i)} aria-label={`手牌${i + 1}枚目`}>
                <Tile t={t} />
                <span className="cn-tag">{isA && <i className="ta">A</i>}{isB && <i className="tb">B</i>}</span>
                <small>{p != null && p >= 0.005 ? Math.round(p * 100) : ''}</small>
              </button>
            );
          })}
        </div>
        {mode === 'swap' && (
          <div className="cn-palette">
            {swapAt == null ? <small className="quiet">入れ替える手牌をタップしてください</small> : PALETTE.map((t) => {
              const full = countsOf(hand)[kindOfIdx(t)] >= 4 && kindOf(t) !== kindOf(hand[swapAt]);
              return <button key={t} className="cn-p" disabled={full} onClick={() => swapTo(t)}><Tile t={t} cls="sm" /></button>;
            })}
          </div>
        )}
        <div className="cn-cands">
          <CandBox label="A" c={a} ok={aOk} canRiichi={canRiichi(a)} setRiichi={(r) => setA({ ...a, riichi: r })} />
          <CandBox label="B" c={b} ok={bOk} canRiichi={canRiichi(b)} setRiichi={(r) => setB({ ...b, riichi: r })} />
        </div>
      </div>

      <details className="cn-whatif">
        <summary>もしも：点数を変える{scoreChanged ? '（変更中）' : ''}</summary>
        <div className="cn-scores">
          {[0, 1, 2, 3].map((s) => (
            <label key={s} className="small">{wind(s)} {names[s]}
              <input type="number" step={100} inputMode="numeric" value={scores[s]} onChange={(e) => { const v = [...scores]; v[s] = Math.round(Number(e.target.value) || 0); setScores(v); }} />
            </label>
          ))}
        </div>
      </details>
      {(handChanged || scoreChanged) && <p className="small cn-changed">もしもの局面：{changedText} <button className="small-btn" onClick={reset}>元に戻す</button></p>}

      <table className="cn-table">
        <thead><tr><th /><th>A {aOk ? tileText(a.tile) : '―'}</th><th>B {bOk ? tileText(b.tile) : '―'}</th><th>B−A</th></tr></thead>
        <tbody>
          {ai.map((e) => (
            <tr key={e.type}>
              <th>{aiName(e.type)}{e.unit && (e.lossA != null || e.lossB != null) ? <small className="quiet"> 損失</small> : ''}</th>
              <td>{pctS(e.a)}{e.lossA != null && e.lossA >= 0.05 && <small className="loss"> −{e.lossA.toFixed(1)}</small>}</td>
              <td>{pctS(e.b)}{e.lossB != null && e.lossB >= 0.05 && <small className="loss"> −{e.lossB.toFixed(1)}</small>}</td>
              <td>{e.lossA != null && e.lossB != null ? <Diff v={e.lossA - e.lossB} digits={2} suffix={` ${shortUnit(e.unit)}`} /> : e.a != null && e.b != null ? <Diff v={(e.b - e.a) * 100} digits={0} suffix="pt" /> : '―'}</td>
            </tr>
          ))}
          {decision && handChanged && <tr><td colSpan={4} className="quiet small">手牌を変えたので、AIの評価は出せません（元の局面の評価だけです）</td></tr>}
          {simNow ? (
            <>
              <tr className="sep"><th>打牌後</th><td>{shantenText(simNow.a)}</td><td>{shantenText(simNow.b)}</td><td><Diff v={simNow.b.ukeire - simNow.a.ukeire} digits={0} suffix="枚" /></td></tr>
              {simNow.a.danger + simNow.b.danger > 0 && <tr><th>立直者への危険度</th><td>{pctS(simNow.a.danger)}</td><td>{pctS(simNow.b.danger)}</td><td><Diff v={(simNow.a.danger - simNow.b.danger) * 100} digits={1} suffix="%" /></td></tr>}
              <Row name="和了率" a={simNow.a.win} b={simNow.b.win} up />
              <Row name="放銃率" a={simNow.a.dealIn} b={simNow.b.dealIn} />
              <Row name="他家の和了" a={simNow.a.otherWin} b={simNow.b.otherWin} />
              <Row name="流局" a={simNow.a.draw} b={simNow.b.draw} neutral />
              <tr className="strong"><th>局収支</th><td>{signed(simNow.a.delta)}</td><td>{signed(simNow.b.delta)}</td><td><Diff v={simNow.b.delta - simNow.a.delta} digits={0} suffix="点" /></td></tr>
              {simNow.a.ranks && simNow.b.ranks && (
                <>
                  <tr className="strong"><th>平均着順</th><td>{simNow.a.avgRank!.toFixed(2)}</td><td>{simNow.b.avgRank!.toFixed(2)}</td><td><Diff v={simNow.a.avgRank! - simNow.b.avgRank!} digits={2} suffix="" show={() => (simNow.b.avgRank! - simNow.a.avgRank!).toFixed(2).replace(/^(?!-)/, '+')} /></td></tr>
                  <Row name="トップ率" a={simNow.a.ranks[0]} b={simNow.b.ranks[0]} up />
                  <Row name="ラス率" a={simNow.a.ranks[3]} b={simNow.b.ranks[3]} />
                </>
              )}
            </>
          ) : <tr><td colSpan={4} className="quiet small">{aOk && bOk ? '計算しています…' : '候補の牌が手牌にありません。手牌から選び直してください'}</td></tr>}
        </tbody>
      </table>
      <div className="cn-run">
        <label className="small">計算範囲
          <select value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
            <option value="kyoku">この局の収支</option>
            <option value="hanchan">半荘終了まで（着順）</option>
          </select>
        </label>
        <label className="small">試行数
          <select value={trials} onChange={(e) => setTrials(Number(e.target.value))}>{TRIALS.map((n) => <option key={n} value={n}>{n}回</option>)}</select>
        </label>
      </div>
      <p className="quiet small cn-honest">試算は、牌効率（向聴数・受け入れ）と立直者への危険度の目安で1局を打ち分けた<b>おおまかな見積もり</b>です（自分の和了は1翻の役がある前提、他家の手は読みません）。強いAIの読みではないので、AIの評価と合わせて傾向を見るのに使ってください。{scope === 'hanchan' ? '残りの局は連荘なしの目安の分布で打っています。' : ''}</p>

      <div className="cn-consult stack">
        <b>考えを書いて相談する</b>
        <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder={`例：推奨は${tileText(a.tile)}だが、下家の染め手が見えるので${tileText(b.tile)}を先に切る方が有利だと思った`} aria-label="自分の考え" />
        <div className="row wrap">
          <button className="primary" onClick={async () => { setCopied(await copyText(prompt())); }} disabled={!aOk || !bOk}>{copied ? 'コピーしました' : '相談の文をコピー'}</button>
        </div>
        {copied && <p className="quiet small">claude.ai で新しいチャットを開き、コピーした文を貼って送ってください。返事は下の欄に貼るとノートに残せます。</p>}
        {(answer || copied) && <textarea className="cn-answer" rows={answer ? 10 : 3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Claude の返事を貼る" aria-label="Claude の返事" />}
        <div className="row between">
          <small className="quiet">{saved}</small>
          <button onClick={save} disabled={!aOk || !bOk}>ノートに残す</button>
        </div>
      </div>
    </div>
  );
}

function CandBox({ label, c, ok, canRiichi, setRiichi }: { label: string; c: Candidate; ok: boolean; canRiichi: boolean; setRiichi: (r: boolean) => void }) {
  return (
    <div className={`cn-cand ${label === 'A' ? 'ca' : 'cb'}`}>
      <b>{label}</b>
      {ok ? <Tile t={c.tile} cls="sm" /> : <span className="quiet">―</span>}
      <span>{ok ? `打${tileText(c.tile)}` : '手牌から選ぶ'}</span>
      {canRiichi && <label className="small cn-riichi"><input type="checkbox" checked={c.riichi} onChange={(e) => setRiichi(e.target.checked)} />立直</label>}
    </div>
  );
}

function Row({ name, a, b, up = false, neutral = false }: { name: string; a: number; b: number; up?: boolean; neutral?: boolean }) {
  const d = (b - a) * 100;
  return <tr><th>{name}</th><td>{pctS(a)}</td><td>{pctS(b)}</td><td>{neutral ? <span className="quiet">{signedN(d, 1)}%</span> : <Diff v={up ? d : -d} digits={1} suffix="%" show={() => `${signedN(d, 1)}`} />}</td></tr>;
}
/** 差（v＞0 が B の方が良い）。show で表示の文字を変えられる */
function Diff({ v, digits, suffix, show }: { v: number; digits: number; suffix: string; show?: (v: number) => string }) {
  const tiny = Math.abs(v) < 0.5 * 10 ** -digits;
  return <span className={`cn-diff ${tiny ? '' : v > 0 ? 'better' : 'worse'}`}>{show ? show(v) : signedN(v, digits)}{suffix}</span>;
}

const pctS = (p: number | null | undefined) => (p == null ? '―' : `${(p * 100).toFixed(p < 0.1 && p > 0 ? 1 : 0)}%`);
const signedN = (v: number, d: number) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v).toFixed(d)}`;
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(Math.round(v)).toLocaleString()}`;
const shantenText = (r: SimResult) => `${r.shanten <= 0 ? '聴牌' : `${r.shanten}向聴`}・${r.ukeire}枚`;
const shortUnit = (u: string | null) => (u ?? 'pt').replace(/（.*$/, '');
const kindOfIdx = (t: TileN) => { const k = kindOf(t); return k >= 41 ? 27 + k - 41 : (Math.floor(k / 10) - 1) * 9 + (k % 10) - 1; };
/** 手牌の違い（例：5m→6m） */
function handDiff(from: TileN[], to: TileN[]): string {
  const out: string[] = [];
  for (let i = 0; i < from.length; i++) if (from[i] !== to[i]) out.push(`${tileText(from[i])}→${tileText(to[i])}`);
  return `${out.join('・')}に入れ替え`;
}
