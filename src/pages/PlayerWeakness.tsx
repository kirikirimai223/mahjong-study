// プレイヤー画面の「弱点レポート」と「雀風」：場面ごとの悪手率（みんなの平均の線つき）、いちばんの課題と代表的な悪手、
// 次の対局で意識すること、4つの軸の雀風
import { aiName } from '../lib/aiName';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { roundLabelOf } from '../lib/data';
import { mjaiTile } from '../lib/naga';
import { Tile, useTileCss } from '../lib/tiles';
import {
  axisWord, examplesOf, groupTotals, MIN_N, rate, SITUATIONS, situationOf, styleAxes, worstSituation,
  type BadMove, type StyleAxis, type WeaknessData,
} from '../lib/weakness';

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

export function PlayerWeakness({ data, who, players }: { data: WeaknessData; who: string; players: 3 | 4 }) {
  useTileCss();
  const entry = data.get(who)?.[players];
  // くらべる相手は、ほかのメンバー（この人を除く）
  const group = useMemo(() => groupTotals(data, players, who), [data, players, who]);
  const types = entry ? [...entry.types.values()].filter((t) => t.all.n).sort((a, b) => b.all.n - a.all.n) : [];
  const [picked, setPicked] = useState<string | null>(null);
  const t = types.find((x) => x.type === picked) ?? types[0];
  if (!entry) return null;
  const g = t ? group.types.get(t.type) : undefined;
  const worst = t ? worstSituation(t) : null;
  // 目盛りの上限（いちばん高い悪手率が収まるよう、10%刻み）
  const top = t ? Math.max(0.1, ...SITUATIONS.map((s) => (t.by[s.id].n ? rate(t.by[s.id]) : 0)), ...SITUATIONS.map((s) => (g?.by[s.id].n ? rate(g.by[s.id]) : 0))) : 0.1;
  const scale = Math.ceil(top * 10) / 10;
  const near = types.filter((x) => x.all.n >= 30).sort((a, b) => b.match / b.all.n - a.match / a.all.n)[0];

  return (
    <>
      <h3>弱点レポート</h3>
      {!t ? <p className="quiet">この人の家を解析した局はまだありません。</p> : (
        <section className="weak stack">
          <div className="row between">
            <span className="quiet small">AIのタイプ</span>
            {types.length > 1
              ? <select value={t.type} onChange={(e) => setPicked(e.target.value)} aria-label="AIのタイプ">{types.map((x) => <option key={x.type} value={x.type}>{aiName(x.type)}</option>)}</select>
              : <b>{aiName(t.type)}</b>}
          </div>
          <div className="weak-kpi">
            <div><small className="quiet">悪手率</small><b>{pct(rate(t.all))}</b><small className="quiet">{t.all.bad}/{t.all.n} 判断</small></div>
            <div><small className="quiet">いちばんの課題</small><b>{worst ? situationOf(worst).short : '―'}</b><small className="quiet">{worst ? pct(rate(t.by[worst])) : `場面ごとに${MIN_N}判断以上たまると出ます`}</small></div>
          </div>

          <ul className="weak-bars" aria-label="場面ごとの悪手率">
            {SITUATIONS.map((s) => {
              const c = t.by[s.id];
              const avg = g && g.by[s.id].n ? rate(g.by[s.id]) : null;
              const few = c.n < MIN_N;
              return (
                <li key={s.id} className={`${few ? 'few' : ''} ${s.id === worst ? 'worst' : ''}`}>
                  <span className="wb-label">{s.label}</span>
                  <span className="wb-track">
                    {!!c.n && <span className="wb-fill" style={{ width: `${Math.min(100, (rate(c) / scale) * 100)}%` }} />}
                    {avg != null && <span className="wb-avg" style={{ left: `${Math.min(100, (avg / scale) * 100)}%` }} title={`ほかのメンバーの平均 ${pct(avg)}`} />}
                  </span>
                  <span className="wb-val">{c.n ? pct(rate(c)) : '―'}<small className="quiet">{c.bad}/{c.n}</small></span>
                </li>
              );
            })}
          </ul>
          <p className="quiet small">縦の線は、ほかのメンバーの同じ場面の悪手率です。判断が{MIN_N}回より少ない場面は薄く出しています。1つの判断が、いくつかの場面に入ることがあります。</p>

          {worst && (
            <div className="weak-focus stack">
              <b>「{situationOf(worst).label}」で悪手が多めです</b>
              <p className="small">
                この場面の悪手率は {pct(rate(t.by[worst]))}（{t.by[worst].bad}/{t.by[worst].n}）で、全体の {pct(rate(t.all))} より高めです。
                {g && g.by[worst].n ? ` ほかのメンバーの平均は ${pct(rate(g.by[worst]))} です。` : ''}
              </p>
              <BadList moves={examplesOf(t, worst)} />
              <b className="small">次の対局で意識すること</b>
              <ul className="weak-tips">{situationOf(worst).tips.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          )}
        </section>
      )}

      <h3>雀風</h3>
      <section className="weak stack">
        {styleAxes(entry, group, t?.type ?? null).map((a) => <Axis key={a.id} a={a} />)}
        {near && <p className="small">いちばんよく一致したAIのタイプは <b>{aiName(near.type)}</b>（一致率 {pct(near.match / near.all.n)}）です。</p>}
        <p className="quiet small">
          ●がこの人、縦の線がほかのメンバーの平均です。押し引き：他家の立直のあと（自分は立直していないとき）に、現物でない牌を切った割合。
          手の進め方：鳴いた局の割合。聴牌したら：立直できる局面になった局のうち、立直した局の割合（解析した局だけ）。AIとの近さ：選んだタイプとの一致率。
        </p>
      </section>
    </>
  );
}

function BadList({ moves }: { moves: BadMove[] }) {
  if (!moves.length) return null;
  const tile = (p: string | null) => { const n = p ? mjaiTile(p) : null; return n != null ? <Tile t={n} cls="sm" /> : <span>{p ?? '―'}</span>; };
  return (
    <ul className="weak-bads">
      {moves.map((m) => (
        <li key={`${m.roundId}:${m.seat}-${m.discardIndex}`}>
          <Link to={`/rounds/${m.roundId}/review?p=${m.seat}-${m.discardIndex}`}>
            <span>{roundLabelOf(m.kyoku, m.honba)} {m.turn}巡目</span>
            <span className="wbd-tiles"><small className="quiet">切った</small>{tile(m.real)}{m.best && m.best.replace(/r$/, '') !== m.real.replace(/r$/, '') && <><small className="quiet">AIは</small>{tile(m.best)}</>}</span>
            {m.p != null && <small className="quiet">AIが選ぶ割合 {pct(m.p)}</small>}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Axis({ a }: { a: StyleAxis }) {
  const word = axisWord(a) ?? (a.me != null ? 'くらべる相手がまだいません' : null);
  return (
    <div className={`weak-axis ${a.me == null ? 'few' : ''}`}>
      <div className="row between small"><b>{a.label}</b><span className="quiet">{word ?? 'まだ数がありません'}{a.me != null ? `（${pct(a.me)}）` : ''}</span></div>
      <div className="wa-track">
        <span className="quiet small">{a.low}</span>
        <span className="wa-line">
          {a.group != null && <span className="wa-avg" style={{ left: `${a.group * 100}%` }} title={`ほかのメンバーの平均 ${pct(a.group)}`} />}
          {a.me != null && <span className="wa-me" style={{ left: `${a.me * 100}%` }} />}
        </span>
        <span className="quiet small">{a.high}</span>
      </div>
    </div>
  );
}
