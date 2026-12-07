// 宿題（Things 3 風のリスト）のデータ
import { supabase, type StudySession } from './supabase';

export type Homework = {
  id: string; session_id: string | null; title: string; tag: string; due_on: string | null;
  round_id: string | null; position_key: string | null; sort: number; created_at: string;
};
export type HomeworkData = { items: Homework[]; done: Set<string>; doneBy: Map<string, number>; sessions: StudySession[] };

export async function loadHomework(memberId: string): Promise<HomeworkData> {
  const [h, d, s] = await Promise.all([
    supabase.from('study_homework').select('id, session_id, title, tag, due_on, round_id, position_key, sort, created_at').order('sort').order('created_at'),
    supabase.from('study_homework_done').select('homework_id, member_id'),
    supabase.from('study_sessions').select('*').order('held_on', { ascending: false }),
  ]);
  if (h.error) throw h.error;
  if (d.error) throw d.error;
  if (s.error) throw s.error;
  const rows = d.data as { homework_id: string; member_id: string }[];
  const doneBy = new Map<string, number>();
  for (const r of rows) doneBy.set(r.homework_id, (doneBy.get(r.homework_id) ?? 0) + 1);
  return { items: h.data as Homework[], done: new Set(rows.filter((r) => r.member_id === memberId).map((r) => r.homework_id)), doneBy, sessions: s.data as StudySession[] };
}

export async function setDone(id: string, done: boolean, memberId: string) {
  const q = done
    ? supabase.from('study_homework_done').insert({ homework_id: id, member_id: memberId })
    : supabase.from('study_homework_done').delete().eq('homework_id', id).eq('member_id', memberId);
  const { error } = await q;
  if (error && !(done && /duplicate/.test(error.message))) throw error;
}

export async function addHomework(h: Pick<Homework, 'session_id' | 'title' | 'tag' | 'due_on' | 'round_id' | 'position_key'>) {
  const { error } = await supabase.from('study_homework').insert(h);
  if (error) throw error;
}
export async function deleteHomework(id: string) {
  const { error } = await supabase.from('study_homework').delete().eq('id', id);
  if (error) throw error;
}

const todayStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** 宿題の向かう先：今日以降でいちばん近い勉強会、なければいちばん新しい勉強会 */
export function targetSession(sessions: StudySession[], today = todayStr()): StudySession | undefined {
  const up = sessions.filter((s) => s.held_on >= today).sort((a, b) => a.held_on.localeCompare(b.held_on));
  return up[0] ?? [...sessions].sort((a, b) => b.held_on.localeCompare(a.held_on))[0];
}

/** 期限の表示（今日・明日・あとN日・過ぎた） */
export function dueText(due: string | null, today = todayStr()): { text: string; tone: '' | 'soon' | 'late' } | null {
  if (!due) return null;
  const days = Math.round((Date.parse(due) - Date.parse(today)) / 86400000);
  if (days < 0) return { text: `${-days}日すぎ`, tone: 'late' };
  if (days === 0) return { text: '今日まで', tone: 'soon' };
  if (days === 1) return { text: '明日まで', tone: 'soon' };
  const [, m, d] = due.split('-').map(Number);
  return { text: `${m}/${d}まで（あと${days}日）`, tone: days <= 3 ? 'soon' : '' };
}
