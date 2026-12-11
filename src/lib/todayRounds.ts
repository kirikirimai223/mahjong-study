// ホームの「今日の局」：昨日から3か月前まで、少しずつ前の勉強会から AI と分かれた局（何切るの問題）を1つずつ選ぶ
import type { QuizQuestion } from './quiz';

/** 何日前の勉強会から出すか */
export const TODAY_OFFSETS = [1, 3, 7, 14, 30, 60, 90];

export type TodayCard = { q: QuizQuestion; held: string; days: number; label: string };

const DAY = 86400000;
const dayNum = (iso: string) => Math.floor(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / DAY);
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** 何日前かの言い方 */
export function agoLabel(days: number): string {
  if (days <= 0) return '今日';
  if (days === 1) return '昨日';
  if (days === 2) return '一昨日';
  if (days < 7) return `${days}日前`;
  if (days < 25) return `${Math.round(days / 7)}週間前`;
  if (days < 350) return `${Math.max(1, Math.round(days / 30))}か月前`;
  return `${Math.round(days / 365)}年前`;
}

/**
 * 区切りの日ごとに、いちばん近い日の勉強会を1つ選び（同じ勉強会は2回使わない）、その勉強会の問題から1つ出す。
 * 近い日の勉強会がない区切り（ずれが区切りの半分を超える）は飛ばす。問題の選び方は日付で変わり、同じ日のうちは変わらない
 */
export function pickToday(qs: QuizQuestion[], heldOf: (roundId: string) => string | undefined, today: Date = new Date()): TodayCard[] {
  const t = dayNum(isoOf(today));
  const bySession = new Map<string, QuizQuestion[]>();
  for (const q of qs) {
    const h = heldOf(q.roundId);
    if (!h || dayNum(h) >= t) continue;
    bySession.set(h, [...(bySession.get(h) ?? []), q]);
  }
  const dates = [...bySession.keys()];
  const used = new Set<string>();
  const out: TodayCard[] = [];
  for (const off of TODAY_OFFSETS) {
    let best: string | null = null, bestD = Infinity;
    for (const d of dates) {
      if (used.has(d)) continue;
      const diff = Math.abs(t - dayNum(d) - off);
      if (diff < bestD || (diff === bestD && best != null && d > best)) { best = d; bestD = diff; }
    }
    if (best == null || bestD > Math.max(1, Math.floor(off / 2))) continue;
    used.add(best);
    const list = bySession.get(best)!;
    const days = t - dayNum(best);
    const q = list[hash(`${isoOf(today)} ${best}`) % list.length];
    out.push({ q, held: best, days, label: agoLabel(days) });
  }
  return out;
}

function hash(s: string) { let v = 7; for (const c of s) v = (v * 31 + c.charCodeAt(0)) >>> 0; return v; }
