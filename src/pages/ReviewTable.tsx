// 振り返りの卓：NAGAの解析画面のように、4人の河を中央の周りに、手牌を卓の縁に並べる。
// 選んだ視点の家を手前（下）にし、ほかの家は下家＝右・対面＝上・上家＝左に回して置く。
import type { ReplayFrame, ReplaySeat } from '../core/replay';
import { kindOf } from '../core/types';
import { Tile } from '../lib/tiles';
import { mjaiTile, probOf, tileToMjai, type NagaDecision, type NagaOther } from '../lib/naga';
import { END_KINDS, KAN_NAME, SEAT_COLORS, kanBars, type SeatInfo } from '../lib/nagaLook';

const WIND = ['東', '南', '西', '北'];
const KYOKU = ['東一局', '東二局', '東三局', '東四局', '南一局', '南二局', '南三局', '南四局', '西一局', '西二局', '西三局', '西四局'];
const ROT = [0, -90, 180, 90]; // 手前・下家・対面・上家

export type TableSetup = { kyoku: number; honba: number; kyotaku: number; scores: number[]; doraIndicators: number[] };

/** 打牌した直後の家：切った牌を手牌から河へ移す（鳴きの判断は、牌が河に置かれた後の局面で見る） */
function afterCut(s: ReplaySeat, f: ReplayFrame): ReplaySeat {
  const all = [...s.hand, ...(s.drawn !== undefined ? [s.drawn] : [])];
  let i = f.tsumogiri && s.drawn !== undefined ? all.length - 1 : all.indexOf(f.tile);
  if (i < 0) i = all.findIndex((t) => kindOf(t) === kindOf(f.tile));
  const hand = i >= 0 ? all.filter((_, j) => j !== i) : all;
  hand.sort((x, y) => kindOf(x) - kindOf(y) || x - y);
  return { ...s, hand, drawn: undefined, river: [...s.river, { tile: f.tile, tsumogiri: f.tsumogiri, riichi: f.riichi, called: false }] };
}

export function ReviewTable({ frame, names, setup, view, randomized, naga, nagaType, afterDiscard = false, others, nagaLook = false, kan, info }: {
  frame: ReplayFrame; names: string[]; setup: TableSetup; view: number; randomized: number[];
  naga?: NagaDecision; nagaType: number;
  /** 打牌する家から見た、ほかの家の聴牌率（NAGA）。あれば名前の下に出す */
  others?: NagaOther[];
  /** 打牌した後の局面で描く（鳴きの判断を見るとき）。切った牌は河の最後に置いて強調する */
  afterDiscard?: boolean;
  /** 表示：NAGA風。手前の手牌の上に推奨度の棒、下に放銃の危険度の棒（上家・対面・下家の色）を出し、聴牌率は卓の下の得点ボードに出す */
  nagaLook?: boolean;
  /** NAGA風：打牌する家の槓の評価（skip・ankan・kakan の 0〜1）。手牌の右に「暗槓」「加槓」の棒を出す */
  kan?: Record<string, number> | null;
  /** NAGA風：席ごとの見込み。名前の下に、ほかの家は聴牌率（NAGA）といちばん危ない牌（Miai）、手前の家は和了・放銃の見込み（NAGA）を出す */
  info?: SeatInfo[];
}) {
  const dealer = setup.kyoku % 4;
  const end = frame.end;
  return (
    <div className={`rtable ${nagaLook ? 'naga-band' : ''} ${!frame.end && nagaLook && info ? 'with-info' : ''}`} data-view={view}>
      <div className="r-center">
        <b>{KYOKU[setup.kyoku] ?? ''}</b>
        <small>{setup.honba}本場・供託{setup.kyotaku}</small>
        <span className="r-mid">
          <span className="r-dora">{setup.doraIndicators.map((t, i) => <Tile key={i} t={t} />)}</span>
          {end && <span className={`r-end ${end.kind}`}>{end.kind === 'tsumo' ? 'ツモ' : end.kind === 'ron' ? 'ロン' : end.points}</span>}
        </span>
      </div>
      {[0, 1, 2, 3].map((seat) => {
        const rel = (seat - view + 4) % 4;
        const acting = seat === frame.seat && !end;
        const cutInRiver = acting && afterDiscard;
        const s = cutInRiver ? afterCut(frame.seats[seat], frame) : frame.seats[seat];
        const winner = end && end.winner === seat;
        const ronFrom = end && end.kind === 'ron' && end.from === seat && end.from !== end.winner;
        return (
          <div key={seat} className={`r-layer rel${rel} ${acting ? 'acting' : ''} ${winner ? 'winner' : ''}`} style={{ transform: `rotate(${ROT[rel]}deg)` }}>
            <div className={`r-label ${!end && nagaLook && info ? 'with-info' : ''}`}>
              <span><span className="w">{WIND[(seat - dealer + 4) % 4]}</span>{names[seat]}</span>
              <span>
                <span className="sc">{setup.scores[seat]}</span>
                {end && end.deltas[seat] ? <span className={`d ${end.deltas[seat] > 0 ? 'p' : 'm'}`}>{end.deltas[seat] > 0 ? '+' : ''}{end.deltas[seat]}</span> : null}
                {randomized.includes(seat) && <span className="guess">仮</span>}
                {!end && !nagaLook && (() => { const o = others?.find((x) => x.seat === seat); return o?.tenpai != null ? <span className={`tp ${o.tenpai >= 0.5 ? 'hot' : ''}`} title="打牌する家から見た聴牌率">聴{Math.round(o.tenpai * 100)}%</span> : null; })()}
              </span>
              {!end && nagaLook && info && <SeatLine x={info[seat]} me={rel === 0} />}
            </div>
            <River s={s} ronTile={ronFrom ? s.river.length - 1 : -1} cutTile={cutInRiver ? s.river.length - 1 : -1} />
            <Hand s={s} big={rel === 0} cutTile={acting && !cutInRiver ? frame.tile : undefined}
              winTile={winner ? end!.tile : undefined} tsumo={!!winner && end!.kind === 'tsumo'}
              naga={acting && !cutInRiver ? naga : undefined} nagaType={nagaType}
              look={nagaLook && rel === 0 ? 'naga' : undefined} others={nagaLook && rel === 0 && acting && !cutInRiver ? others : undefined} actor={seat}
              kan={nagaLook && rel === 0 && acting && !cutInRiver ? kan : undefined} />
          </div>
        );
      })}
    </div>
  );
}

function River({ s, ronTile, cutTile = -1 }: { s: ReplaySeat; ronTile: number; cutTile?: number }) {
  // 6枚ずつの段に分けて並べる（立直宣言牌は横向きで幅が広いので、折り返しに任せると段が5枚になる）
  const rows = Array.from({ length: Math.ceil(s.river.length / 6) }, (_, r) => s.river.slice(r * 6, r * 6 + 6));
  return (
    <div className="r-river">
      {rows.map((row, ri) => (
        <div key={ri} className="r-row">
          {row.map((x, j) => {
            const i = ri * 6 + j;
            return <Tile key={i} t={x.tile} cls={`${x.riichi ? 'yoko' : ''} ${x.tsumogiri ? 'tg' : ''} ${x.called ? 'called' : ''} ${i === ronTile ? 'ron' : ''} ${i === cutTile ? 'just-cut' : ''}`} />;
          })}
        </div>
      ))}
    </div>
  );
}

function Hand({ s, big, cutTile, winTile, tsumo, naga, nagaType, look, others, actor, kan }: {
  s: ReplaySeat; big: boolean; cutTile?: number; winTile?: number; tsumo: boolean; naga?: NagaDecision; nagaType: number;
  look?: 'naga'; others?: NagaOther[]; actor: number; kan?: Record<string, number> | null;
}) {
  // 切った牌を1枚だけ強調する（ツモ切りならツモ牌、手出しなら手牌の同じ牌）
  const cutDrawn = cutTile !== undefined && s.drawn !== undefined && s.drawn === cutTile;
  const cutAt = cutTile !== undefined && !cutDrawn ? s.hand.findIndex((t) => t === cutTile) : -1;
  // 放銃の危険度の棒：上家・対面・下家の順に左から（NAGAと同じ並びと色）。0.4%未満は出さない
  const dangerRows = others ? [3, 2, 1].map((rel) => ({ rel, o: others.find((x) => (x.seat - actor + 4) % 4 === rel) })) : [];
  const danger = (t: number) => {
    if (!dangerRows.length) return null;
    const k = tileToMjai(t);
    return (
      <span className="r-danger" title="放銃の危険度（上家・対面・下家）">
        {dangerRows.map(({ rel, o }) => {
          const v = Math.min(1, o?.danger[k] ?? 0);
          return <i key={rel} style={{ background: SEAT_COLORS[rel], height: v >= 0.004 ? `${0.5 + v * 4.5}cqw` : 0, opacity: 0.55 + v * 0.45 }} />;
        })}
      </span>
    );
  };
  const bar = (t: number) => {
    if (!naga) return look === 'naga' ? danger(t) : null;
    const p = probOf(naga, nagaType, t);
    const num = p != null && p >= 0.1 ? <em>{Math.round(p * 100)}</em> : null;
    // NAGA風：棒は牌の上に伸ばし、数字は棒の先に出す
    if (look === 'naga') return <><span className="r-bar up"><i style={{ height: `${Math.round((p ?? 0) * 100)}%` }}>{num}</i></span>{danger(t)}</>;
    return <span className="r-bar"><i style={{ height: `${Math.round((p ?? 0) * 100)}%` }} />{num}</span>;
  };
  const extra = winTile !== undefined ? winTile : s.drawn;
  return (
    <div className={`r-hand ${big ? 'big' : ''} ${look === 'naga' ? 'naga-look' : naga ? 'with-bars' : ''}`}>
      {s.hand.map((t, i) => <span key={i} className="r-ht"><Tile t={t} cls={i === cutAt ? 'cut' : ''} />{bar(t)}</span>)}
      {extra !== undefined && (
        <span className="r-ht drawn">
          <Tile t={extra} cls={`${cutDrawn ? 'cut' : ''} ${winTile !== undefined ? 'win' : ''}`} />
          {winTile === undefined && bar(extra)}
          {winTile !== undefined && <em className="r-win">{tsumo ? 'ツモ' : 'ロン'}</em>}
        </span>
      )}
      {kanBars(kan).map(({ key, p }) => (
        <span key={key} className="r-ht r-kan" title={`${KAN_NAME[key]}の推奨度`}>
          <b>{KAN_NAME[key]}</b>
          <span className="r-bar up"><i style={{ height: `${Math.round(p * 100)}%` }}>{p >= 0.1 ? <em>{Math.round(p * 100)}</em> : null}</i></span>
        </span>
      ))}
      {s.melds.length > 0 && <span className="r-gap" />}
      {s.melds.map((m, i) => (
        <span key={i} className="r-meld">
          {m.tiles.map((t, j) => <Tile key={j} t={t} cls={`${m.kind === 'ankan' && (j === 0 || j === 3) ? 'back' : ''} ${m.called !== undefined && j === 0 ? 'yoko' : ''}`} />)}
        </span>
      ))}
    </div>
  );
}

/** NAGAの選択：打牌した家の手牌を大きく並べ、牌ごとの評価を下に棒と%で出す（NAGAの解析画面の手牌と同じ見せ方） */
export function NagaHand({ s, naga, nagaType, cutTile }: { s: ReplaySeat; naga: NagaDecision; nagaType: number; cutTile: number }) {
  const cutDrawn = s.drawn !== undefined && s.drawn === cutTile;
  const cutAt = !cutDrawn ? s.hand.findIndex((t) => t === cutTile) : -1;
  const cell = (t: number, cut: boolean, key: string | number, drawn = false) => {
    const p = probOf(naga, nagaType, t);
    return (
      <span key={key} className={`nh-t ${drawn ? 'drawn' : ''}`}>
        <Tile t={t} cls={cut ? 'cut' : ''} />
        <span className="nh-bar"><i style={{ height: `${Math.round((p ?? 0) * 100)}%` }} /></span>
        <small>{p == null ? '' : p >= 0.005 ? `${Math.round(p * 100)}` : ''}</small>
      </span>
    );
  };
  return (
    <div className="naga-hand">
      {s.hand.map((t, i) => cell(t, i === cutAt, i))}
      {s.drawn !== undefined && cell(s.drawn, cutDrawn, 'd', true)}
    </div>
  );
}

const pc = (p: number) => (p > 0 && p < 0.01 ? '<1' : String(Math.round(p * 100)));
/** NAGA風：名前の下の1行。ほかの家は「聴12% 危[牌]8%」、手前の家は「和54 放11 横16 流16」 */
function SeatLine({ x, me }: { x: SeatInfo; me: boolean }) {
  if (me) {
    if (!x.end) return null;
    // 1行に収めるため％は省く
    return (
      <span className="r-info" title="この局の見込み（和了・放銃・横移動・流局、％）">
        {END_KINDS.map((k, c) => <span key={k.label}><em style={{ color: k.color, opacity: 1 }}>{k.label[0]}</em>{pc(x.end![c] ?? 0)}</span>)}
      </span>
    );
  }
  if (x.tenpai == null && !x.danger) return null;
  const t = x.danger ? mjaiTile(x.danger.tile) : null;
  return (
    <span className="r-info">
      {x.tenpai != null && <span className={x.tenpai >= 0.5 ? 'hot' : ''} title="打牌する家から見た聴牌率"><em>聴</em>{pc(x.tenpai)}%</span>}
      {x.danger && t != null && <span className={x.danger.p >= 0.05 ? 'hot' : ''} title="打牌する家の牌で、この家にいちばん危ない牌と放銃率（Miai）"><em>危</em><Tile t={t} />{pc(x.danger.p)}%</span>}
    </span>
  );
}
