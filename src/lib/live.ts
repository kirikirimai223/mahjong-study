// 当日モード（テレビの大きな画面）：今の局の点数・結果・AIと分かれた打牌
import { parseTenhou, type TenhouJson } from '../core/tenhou';
import { replayFrames } from '../core/replay';
import { tileName, type Tile } from '../core/types';
import { discardBad, mjaiTile, type NagaKyoku } from './naga';

export type LiveFlag = { seat: number; turn: number; real: string; best: string; p: number };
export type LiveRound = {
  names: string[];
  /** 局の始めの点数と、この局の収支 */
  start: number[]; deltas: number[];
  dealer: number;
  kind: 'tsumo' | 'ron' | 'ryukyoku' | 'none';
  head: string; main: string; tags: string[];
};

const kindKey = (p: string) => p.replace(/r$/, '');
const name = (m: string) => { const t = mjaiTile(m); return t == null ? m : tileName(t as Tile); };

export function liveRound(json: TenhouJson): LiveRound | null {
  let log;
  try { log = parseTenhou(JSON.stringify(json)); } catch { return null; }
  const names = log.meta.names.map((n, i) => n || ['東家', '南家', '西家', '北家'][i]);
  const start = [...log.setup.scores];
  let end;
  try { end = replayFrames(log).at(-1)?.end; } catch { end = undefined; }
  const deltas = end?.deltas ?? [0, 0, 0, 0];
  const dealer = log.setup.kyoku % 4;
  if (!end) return { names, start, deltas, dealer, kind: 'none', head: '結果はまだ', main: '', tags: [] };
  if (end.kind === 'ryukyoku') return { names, start, deltas, dealer, kind: 'ryukyoku', head: '流局', main: end.points || '流局', tags: [] };
  const w = names[end.winner!];
  const head = end.kind === 'tsumo' ? `${w}のツモ` : `${w}のロン（${names[end.from!]}から）`;
  const gain = Math.max(...deltas);
  return { names, start, deltas, dealer, kind: end.kind, head, main: end.points || (gain > 0 ? `+${gain.toLocaleString('en-US')}` : ''), tags: end.yaku };
}

/** この局でAIと分かれた打牌（悪手になったものを、悪い順に） */
export function liveFlags(k: NagaKyoku | null | undefined, type: string, limit = 4): LiveFlag[] {
  if (!k) return [];
  return k.decisions
    .filter((d) => d.realP[0] != null && d.pred[0] != null && kindKey(d.pred[0]!) !== kindKey(d.real) && discardBad(d, 0, type))
    .sort((a, b) => a.realP[0]! - b.realP[0]!)
    .slice(0, limit)
    .map((d) => ({ seat: d.seat, turn: d.discardIndex + 1, real: name(kindKey(d.real)), best: name(kindKey(d.pred[0]!)), p: d.realP[0]! }));
}

/** 結果の大きな字を、点数の前で分ける（「30符3飜」「1000-2000点」）。狭い画面で点数の途中で折れないように */
export function splitPoints(main: string): string[] {
  const m = /^(.*[^\d-])(\d[\d-]*点.*)$/.exec(main);
  return m ? [m[1], m[2]] : [main];
}

/** 点数の高い順の席（同点は席の順） */
export const rankOrder = (pts: number[]) => pts.map((_, i) => i).sort((a, b) => pts[b] - pts[a] || a - b);
