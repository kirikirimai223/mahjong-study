// ホーム（記録とグラフ）の集計。画面から切り離して試せるように、ここは純粋な関数だけ
import type { TenhouJson } from '../core/tenhou';
import { buildReports, type PlayerReport, type StatInput } from './playerStats';

export type Range = 'week' | 'month' | 'year';
export type Bar = { label: string; value: number; current: boolean };

const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const md = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}`;

/**
 * 局の日付（勉強会の開催日 'YYYY-MM-DD'）から、期間ごとの局数の棒を作る。
 * week：直近7日（1日ずつ、最後が今日）／month：直近4週（1週ずつ）／year：直近12か月（1か月ずつ）
 */
export function roundBars(dates: string[], range: Range, today = new Date()): Bar[] {
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  if (range === 'week') {
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(t, i - 6), key = ymd(d);
      return { label: i === 6 ? '今日' : '日月火水木金土'[d.getDay()], value: dates.filter((x) => x === key).length, current: i === 6 };
    });
  }
  if (range === 'month') {
    return Array.from({ length: 4 }, (_, i) => {
      const from = ymd(addDays(t, (i - 3) * 7 - 6)), to = ymd(addDays(t, (i - 3) * 7));
      return { label: i === 3 ? '今週' : `${md(addDays(t, (i - 3) * 7 - 6))}〜`, value: dates.filter((x) => x >= from && x <= to).length, current: i === 3 };
    });
  }
  return Array.from({ length: 12 }, (_, i) => {
    const m = new Date(t.getFullYear(), t.getMonth() + i - 11, 1);
    const key = ymd(m).slice(0, 7);
    return { label: `${m.getMonth() + 1}月`, value: dates.filter((x) => x.startsWith(key)).length, current: i === 11 };
  });
}

/** 4人打ち・3人打ちを合わせた、いちばん多く判定したAIの一致率・悪手率 */
export function aiSummary(rep: PlayerReport | undefined) {
  if (!rep) return null;
  const rows = [...rep.byPlayers[4].ai, ...rep.byPlayers[3].ai];
  const by = new Map<string, { type: string; n: number; match: number; bad: number }>();
  for (const r of rows) {
    const x = by.get(r.type) ?? { type: r.type, n: 0, match: 0, bad: 0 };
    x.n += r.n; x.match += r.match; x.bad += r.bad; by.set(r.type, x);
  }
  const top = [...by.values()].sort((a, b) => b.n - a.n)[0];
  if (!top || !top.n) return null;
  return { type: top.type, n: top.n, match: top.match / top.n, bad: top.bad / top.n };
}

/** 全員分をまとめた1人分のような集計（自分の名前が牌譜に無いとき、グループ全体の数字として出す） */
export function groupReport(inputs: StatInput[]): PlayerReport | undefined {
  const all = buildReports(inputs, () => 'all', true);
  return all.get('all');
}

/** ある勉強会の局で、その人の点数の動き（局の開始時の点数＋最後の局の終わり） */
export function scoreLine(inputs: StatInput[], isMe: (raw: string) => boolean): number[] {
  const out: number[] = [];
  for (const x of inputs) {
    const j = x.json as TenhouJson & { log: unknown[][] };
    const seat = (j.name ?? []).findIndex((n) => n && isMe(n));
    if (seat < 0) continue;
    for (const k of j.log ?? []) {
      const sc = k[1] as number[] | undefined;
      if (Array.isArray(sc) && typeof sc[seat] === 'number') out.push(sc[seat]);
    }
  }
  return out;
}

/** 点の並びを、幅 w・高さ h の折れ線（SVG の path）にする */
export function linePath(values: number[], w: number, h: number, pad = 4): string {
  if (values.length < 2) return '';
  const lo = Math.min(...values), hi = Math.max(...values), span = hi - lo || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, pad + (1 - (v - lo) / span) * (h - pad * 2)]);
  return pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

export function greeting(now = new Date()) {
  const h = now.getHours();
  return h < 4 ? 'こんばんは' : h < 11 ? 'おはようございます' : h < 18 ? 'こんにちは' : 'こんばんは';
}
