// 振り返りの「表示：NAGA風」：NAGAの解析画面のように、卓の下に局と4家の得点ボード（聴牌率の棒）を出す
// （卓の手牌の棒と真ん中の終局・期待順位の見込みは ReviewTable、終局の見込みのグラフは ReviewNav）
import type { ReplayFrame } from '../core/replay';
import { Tile } from '../lib/tiles';
import type { NagaOther } from '../lib/naga';
import { REL_NAME, SEAT_COLORS } from '../lib/nagaLook';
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
