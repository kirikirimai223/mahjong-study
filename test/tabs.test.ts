import { describe, expect, it } from 'vitest';
import { activeTab, showTabBar, TABS } from '../src/lib/tabs';
import { homeGuide } from '../src/lib/homeGuide';

describe('下のメニュー', () => {
  it('5つのタブがある', () => {
    expect(TABS.map((t) => t.label)).toEqual(['ホーム', '勉強会', '宿題', '何切る', '成績']);
  });
  it('今の画面に合うタブを光らせる', () => {
    expect(activeTab('/')).toBe('home');
    expect(activeTab('/sessions')).toBe('sessions');
    expect(activeTab('/sessions/abc')).toBe('sessions');
    expect(activeTab('/homework')).toBe('homework');
    expect(activeTab('/quiz')).toBe('quiz');
    expect(activeTab('/players/いいだ')).toBe('players');
    expect(activeTab('/settings')).toBeNull();
    expect(activeTab('/members')).toBeNull();
    expect(activeTab('/sessionsx')).toBeNull();
  });
  it('局の入力・振り返り・当日モードでは出さない', () => {
    expect(showTabBar('/')).toBe(true);
    expect(showTabBar('/sessions/abc')).toBe(true);
    expect(showTabBar('/settings')).toBe(true);
    expect(showTabBar('/rounds/abc')).toBe(false);
    expect(showTabBar('/rounds/abc/review')).toBe(false);
    expect(showTabBar('/live/abc')).toBe(false);
  });
});

describe('ホームのあいさつとボタン', () => {
  it('勉強会がまだないときは、つくるボタンを先に出す', () => {
    const g = homeGuide({ sessions: [], homeworkLeft: null, analyzed: false, hello: 'こんにちは' });
    expect(g.title).toContain('はじめまして');
    expect(g.actions[0]).toMatchObject({ key: 'new', to: '/sessions?new=1' });
  });
  it('最新の勉強会・残りの宿題・何切るの順に並ぶ', () => {
    const g = homeGuide({ sessions: [{ id: 's2', title: '押し引き' }, { id: 's1', title: '' }], homeworkLeft: 3, analyzed: true, hello: 'こんにちは' });
    expect(g.title).toBe('こんにちは！\n今日はどうしますか？');
    expect(g.actions.map((a) => a.key)).toEqual(['latest', 'homework', 'quiz']);
    expect(g.actions[0]).toMatchObject({ to: '/sessions/s2', sub: '押し引き' });
    expect(g.actions[1].label).toBe('宿題をやる（残り3つ）');
  });
  it('宿題が残っていなければ宿題のボタンは出さない', () => {
    const g = homeGuide({ sessions: [{ id: 's1', title: '' }], homeworkLeft: 0, analyzed: false, hello: 'おはようございます' });
    expect(g.actions.map((a) => a.key)).toEqual(['latest', 'quiz']);
    expect(g.actions[0].sub).toBe('（テーマなし）');
  });
  it('読み込み中は何切るのボタンだけ', () => {
    const g = homeGuide({ sessions: null, homeworkLeft: null, analyzed: false, hello: 'こんばんは' });
    expect(g.actions.map((a) => a.key)).toEqual(['quiz']);
  });
});
