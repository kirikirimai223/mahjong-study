import { describe, expect, it } from 'vitest';
import { dueText, targetSession } from '../src/lib/homework';
import type { StudySession } from '../src/lib/supabase';

const s = (id: string, held_on: string): StudySession => ({ id, held_on, title: id, participants: [], note: '', created_at: '' });

describe('targetSession', () => {
  it('今日以降でいちばん近い勉強会', () => {
    expect(targetSession([s('a', '2026-12-20'), s('b', '2026-12-13'), s('c', '2026-12-06')], '2026-12-07')?.id).toBe('b');
  });
  it('先の予定がなければいちばん新しい勉強会', () => {
    expect(targetSession([s('c', '2026-12-06'), s('d', '2026-11-01')], '2026-12-07')?.id).toBe('c');
    expect(targetSession([], '2026-12-07')).toBeUndefined();
  });
});

describe('dueText', () => {
  it('期限の言い方', () => {
    expect(dueText(null)).toBeNull();
    expect(dueText('2026-12-07', '2026-12-07')).toEqual({ text: '今日まで', tone: 'soon' });
    expect(dueText('2026-12-08', '2026-12-07')?.text).toBe('明日まで');
    expect(dueText('2026-12-13', '2026-12-07')).toEqual({ text: '12/13まで（あと6日）', tone: '' });
    expect(dueText('2026-12-05', '2026-12-07')).toEqual({ text: '2日すぎ', tone: 'late' });
  });
});
