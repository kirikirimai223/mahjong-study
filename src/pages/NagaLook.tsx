// 振り返りの「表示：NAGA風」：NAGAの解析画面のように、卓の下に局と4家の得点ボード（聴牌率の棒）とNAGAの一言、
// 終局・順位の見込みと待ちを出す（卓の手牌の棒は ReviewTable、終局の見込みのグラフは ReviewNav）
import type { ReactNode } from 'react';
import type { ReplayFrame } from '../core/replay';
import { Tile } from '../lib/tiles';
import { mjaiTile, type NagaOther, type NagaOutlook } from '../lib/naga';
import { END_KINDS, RANK_COLORS, REL_NAME, SEAT_COLORS, expectedRank, type Bubble } from '../lib/nagaLook';
import type { TableSetup } from './ReviewTable';

const KYOKU = ['東一局', '東二局', '東三局', '東四局', '南一局', '南二局', '南三局', '南四局', '西一局', '西二局', '西三局', '西四局'];
const WIND = ['東', '南', '西', '北'];
const pct1 = (p: number) => `${(p * 100).toFixed(p >= 0.995 || p < 0.1 ? 1 : 0)}%`;

/** 点数（NAGAと同じく末尾の 00 を小さく） */
function Score({ v }: { v: number }) {
  return v % 100 === 0 && v !== 0 ? <b className="nl-sc">{v / 100}<small>00</small></b> : <b className="nl-sc">{v}</b>;
}

/** 卓の下の得点ボード：局（本場・供託・残り枚数・ドラ表示）と、手前の家から反時計回りに4家（席・点数・聴牌率） */
export function NagaHud({ setup, frame, names, view, others, left }: {
  setup: TableSetup; frame: ReplayFrame; names: string[]; view: number;
  /** 打牌する家から見た、ほかの家の聴牌率 */
  others?: NagaOther[];
  left: number;
}) {
  const dealer = setup.kyoku % 4;
  return (
    <div className="nl-hud">
      <div className="nl-kyoku">
        <span><b>{KYOKU[setup.kyoku] ?? ''}</b><small>{setup.honba}本 供{setup.kyotaku}</small><small>残{left}</small></span>
        <span className="nl-dora"><small>ドラ<br />表示</small>{setup.doraIndicators.map((t, i) => <Tile key={i} t={t} />)}</span>
      </div>
      {[0, 1, 2, 3].map((rel) => {
        const seat = (view + rel) % 4;
        const o = others?.find((x) => x.seat === seat);
        const tp = frame.end ? null : o?.tenpai ?? null;
        const acting = !frame.end && frame.seat === seat;
        return (
          <div key={rel} className={`nl-seat ${rel === 0 ? 'me' : ''} ${acting ? 'acting' : ''}`} style={{ ['--seat' as string]: SEAT_COLORS[rel] }}>
            {frame.seats[seat].riichi && <em className="nl-riichi">リーチ</em>}
            <span className="nl-name">{names[seat]}</span>
            <span className="nl-line"><span className="nl-rel" title={`${WIND[(seat - dealer + 4) % 4]}家`}>{REL_NAME[rel]}</span><Score v={setup.scores[seat]} /></span>
            {rel > 0 && (
              <span className="nl-tp" title="打牌する家から見た聴牌率">
                <span className="nl-tpbar"><i style={{ width: `${Math.round((tp ?? 0) * 100)}%` }} /></span>
                <span>{tp == null ? '―' : pct1(tp)}</span>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** NAGAの一言（吹き出し）。name は選んでいるAI（タイプ）の名前 */
export function NagaBubble({ bubble, name }: { bubble: Bubble; name: string }) {
  const t = bubble.tile ? mjaiTile(bubble.tile) : null;
  return (
    <div className={`nl-bubble ${bubble.tone}`}>
      <span className="nl-who">{name}</span>
      <p>{bubble.pre}{t != null && <Tile t={t} />}{bubble.text}</p>
    </div>
  );
}

/** 見込みを積み上げた横の棒と、その下の内訳 */
function Stack({ head, vals, labels, colors, digits, tail }: { head: string; vals: number[]; labels: string[]; colors: string[]; digits: number; tail?: ReactNode }) {
  return (
    <div className="nl-sit-row">
      <span className="k">{head}</span>
      <div>
        <div className="nl-stack">{vals.map((p, c) => <i key={c} title={`${labels[c]} ${pct1(p)}`} style={{ width: `${(p * 100).toFixed(2)}%`, background: colors[c] }} />)}</div>
        <div className="nl-leg">{vals.map((p, c) => <span key={c} style={{ ['--c' as string]: colors[c] }}>{labels[c]}<b>{(p * 100).toFixed(digits)}</b></span>)}</div>
      </div>
      {tail}
    </div>
  );
}

/** その家の状況：この局の終わり方の見込み、最終順位の見込み（期待順位）、待ち */
export function NagaSituation({ outlook, seat, name }: { outlook: NagaOutlook; seat: number; name: string }) {
  const end = outlook.end?.[seat];
  const rank = outlook.rank?.[seat];
  const waits = outlook.waits?.[seat] ?? [];
  return (
    <div className="nl-sit">
      <small className="quiet">{name}の見込み</small>
      {end && <Stack head="終局" vals={end} labels={END_KINDS.map((x) => x.label)} colors={END_KINDS.map((x) => x.color)} digits={0} />}
      {rank && <Stack head="順位" vals={rank} labels={['1位', '2位', '3位', '4位']} colors={RANK_COLORS} digits={0}
        tail={<b className="nl-exp" title="期待順位">{expectedRank(rank).toFixed(2)}<small>位</small></b>} />}
      {outlook.waits && (
        <div className="nl-sit-row">
          <span className="k">待ち</span>
          <div className="nl-waits">{waits.length ? waits.map((w) => { const t = mjaiTile(w); return t == null ? null : <Tile key={w} t={t} />; }) : <span className="quiet">聴牌していません</span>}</div>
        </div>
      )}
    </div>
  );
}
