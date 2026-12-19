import { describe, expect, it } from 'vitest';
import { jobLine, jobTasks, roundLabel, type MiaiJob } from '../src/lib/miaiJob';

const rounds = [
  { id: 'e2', kyoku: 1, honba: 0 },
  { id: 'e1', kyoku: 0, honba: 0 },
  { id: 'e2b', kyoku: 1, honba: 1 },
];

describe('jandemy の中の Miai の解析の順番と進み具合', () => {
  it('東1局A → 東1局C → 東2局A → 東2局C … の順（局の順、局の中はモデルの順）', () => {
    expect(jobTasks(rounds, ['A', 'C']).map((t) => `${t.roundId}${t.bot}`)).toEqual(['e1A', 'e1C', 'e2A', 'e2C', 'e2bA', 'e2bC']);
    expect(jobTasks(rounds, ['B']).every((t) => t.state === 'wait')).toBe(true);
  });
  it('局の名前', () => {
    expect(roundLabel(0, 0)).toBe('東1局');
    expect(roundLabel(5, 2)).toBe('南2局2本場');
  });
  it('進み具合の一言：解析中の局と、終わった数', () => {
    const tasks = jobTasks(rounds, ['A', 'C']);
    const job: MiaiJob = { roundIds: rounds.map((r) => r.id), seat: 0, name: 'x', bots: ['A', 'C'], tasks, done: 0, total: 10, running: true, startedAt: 0 };
    expect(jobLine(job)).toContain('準備しています');
    tasks[0].state = 'done'; tasks[1].state = 'run'; tasks[2].state = 'run';
    expect(jobLine(job)).toBe('東1局などを解析しています（1/6）。終わった局から順に見られます');
    for (const t of tasks) t.state = 'done';
    tasks[5].state = 'error';
    expect(jobLine({ ...job, running: false })).toBe('Miaiの解析が終わりました（5/6。1つは失敗しました）');
  });
});
