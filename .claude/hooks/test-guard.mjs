// 安全フックのテスト。使い方: node .claude/hooks/test-guard.mjs
// 一時フォルダに小さな Git リポジトリを作って確かめる。本物の .env やリポジトリには触らない。
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateGuard } from './guard-core.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const CL = path.join(HERE, 'guard-claude.mjs');
const AG = path.join(HERE, 'guard-antigravity.mjs');

let passed = 0;
const failures = [];
function check(name, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed++;
  else failures.push(`✕ ${name}\n    期待 ${JSON.stringify(expected)} / 実際 ${JSON.stringify(actual)}`);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guards-'));
function repo(name, { staged = {}, tracked = {}, changed = {}, loose = {} } = {}) {
  const dir = path.join(tmp, name);
  const write = (files) => Object.entries(files).forEach(([f, body]) => {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), body);
  });
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', '-c', 'core.excludesFile=', ...a], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
  fs.mkdirSync(dir, { recursive: true });
  git('init', '-q');
  write({ 'README.md': 'x', ...tracked });
  git('add', '-f', '-A');
  git('commit', '-q', '-m', 'first');
  write(staged);
  if (Object.keys(staged).length) git('add', '-f', ...Object.keys(staged));
  write(changed);
  write(loose);
  return { dir, git };
}

try {
  const clean = repo('clean', { staged: { 'src/a.ts': '1', '.env.example': 'KEY=' } }).dir;
  const env = repo('env', { staged: { '.env.local': 'DUMMY=1' } }).dir;
  const local = repo('local', { staged: { '.claude/settings.local.json': '{}' } }).dir;

  const cases = (tool, want, list, cwd = clean) => list.forEach((command) => check(`${tool} ${want ?? '通す'}: ${command}`, evaluateGuard({ tool, args: { command }, cwd })?.decision ?? null, want));

  // ---- .env ----
  cases('Bash', 'deny', [
    'cat .env', 'cat .env.local', 'head -3 .env', 'grep KEY .env', 'rg KEY .env', 'git show HEAD:.env', 'echo X=1 >> .env', 'echo X=1 > .env.local', 'source .env',
    'x=$(<.env)', 'bash -c "cat .env"', 'grep -l KEY .env | xargs cat', 'rm .env.local', 'git add .env',
    'cp .env .env.bak', 'cp .env.example .env', 'cp -f .env.example .env.local', 'cp .env.example .env.local && cat .env.local', 'cp .env.example secret.txt .env.local',
  ]);
  cases('Bash', null, [
    'grep -c "^KEY=" .env', 'grep -q KEY .env', 'grep -l KEY .env', 'test -f .env', 'ls -la .env*',
    'cp .env.example .env.local', '[ -f .env.local ] || cp .env.example .env.local', 'npm ci && cp .env.example .env.local && npm test',
    'cat .env.example', 'git commit -m "fix .env handling"', 'node -e "console.log(process.env.HOME)"',
  ]);
  cases('PowerShell', 'deny', ['Get-Content .env', 'gc .env.local', 'Select-String -Path .env -Pattern KEY', 'Copy-Item .env .env.local', 'Copy-Item -Path .env.example -Destination .env.local -Force', 'cmd /c type .env']);
  cases('PowerShell', null, ['Test-Path .env', 'ls .env*', 'Copy-Item .env.example .env.local', 'Copy-Item -Path .env.example -Destination .env.local']);

  for (const [tool, args, want] of [
    ['Read', { file_path: 'C:\\x\\.env' }, 'deny'], ['Read', { file_path: '.env.local' }, 'deny'], ['Edit', { file_path: '.env' }, 'deny'], ['Write', { file_path: '.env.production' }, 'deny'],
    ['Read', { file_path: '.env.example' }, null], ['Grep', { path: '.env', output_mode: 'content' }, 'deny'], ['Grep', { glob: '.env*', output_mode: 'content' }, 'deny'],
    ['Grep', { path: '.env', output_mode: 'count' }, null], ['Glob', { pattern: '.env*' }, null],
  ]) check(`${tool} ${JSON.stringify(args)}`, evaluateGuard({ tool, args, cwd: clean })?.decision ?? null, want);

  // ---- git ----
  for (const tool of ['Bash', 'PowerShell']) {
    cases(tool, 'deny', ['git clean -xfd', 'git clean -X -f', 'cd x; git clean -xfd', 'git stash -a', 'git stash --all', 'git stash push -a -m memo']);
    cases(tool, null, ['git clean -fd', 'git clean -xn', 'git clean -xfd --dry-run', 'git stash', 'git stash -u', 'echo "git clean -x は使わない"']);
  }
  cases('Bash', null, ['git commit -m x', 'git commit -am x']);
  cases('Bash', 'deny', ['git commit -m x', 'bash -c "git commit -m x"'], env);
  cases('PowerShell', 'deny', ['git commit -m x'], local);

  // test/ の削除
  const files = { 'test/a.test.ts': 'a\nb\nc\nd\ne\n', 'src/x.ts': '1' };
  const stagedDel = repo('staged-del', { tracked: files });
  stagedDel.git('rm', '-q', 'test/a.test.ts');
  cases('Bash', 'deny', ['git commit -m x', 'git commit -am x'], stagedDel.dir);
  cases('Bash', null, ['git restore --staged test && git commit -m x', 'git reset test/a.test.ts && git commit -m x'], stagedDel.dir);
  const movedOut = repo('moved-out', { tracked: files });
  movedOut.git('mv', 'test/a.test.ts', 'a.test.ts');
  cases('Bash', 'deny', ['git commit -m x'], movedOut.dir);
  const movedIn = repo('moved-in', { tracked: files });
  movedIn.git('mv', 'test/a.test.ts', 'test/b.test.ts');
  cases('Bash', null, ['git commit -m x'], movedIn.dir);
  const workDel = repo('work-del', { tracked: files });
  fs.rmSync(path.join(workDel.dir, 'test/a.test.ts'));
  cases('Bash', null, ['git commit -m x'], workDel.dir);
  cases('Bash', 'deny', ['git commit -am x', 'git add -A && git commit -m x', 'git commit test/a.test.ts -m x'], workDel.dir);
  const notYet = repo('not-yet', { tracked: files }).dir;
  cases('Bash', 'deny', ['git rm test/a.test.ts && git commit -m x', 'git rm -r test && git commit -m x'], notYet);
  cases('Bash', null, ['git rm src/x.ts && git commit -m x'], notYet);
  cases('Bash', 'deny', ['git mv test/a.test.ts a.test.ts && git commit -m x', 'git mv test/a.test.ts src/ && git commit -m x', 'git mv test old && git commit -m x', 'cd test && git mv a.test.ts ../a.test.ts && git commit -m x'], notYet);
  cases('PowerShell', 'deny', ['git mv test\\a.test.ts a.test.ts; git commit -m x'], notYet);
  cases('Bash', null, ['git mv test/a.test.ts test/b.test.ts && git commit -m x', 'git mv -n test/a.test.ts a.test.ts && git commit -m x', 'git mv src/x.ts src/y.ts && git commit -m x'], notYet);

  // e2e/ の削除
  const e2eFiles = { 'e2e/a.spec.ts': 'a\nb\n', 'src/x.ts': '1' };
  const e2eDel = repo('e2e-del', { tracked: e2eFiles });
  e2eDel.git('rm', '-q', 'e2e/a.spec.ts');
  cases('Bash', 'deny', ['git commit -m x'], e2eDel.dir);
  const e2eNotYet = repo('e2e-not-yet', { tracked: e2eFiles }).dir;
  cases('Bash', 'deny', ['git rm e2e/a.spec.ts && git commit -m x', 'git mv e2e/a.spec.ts a.spec.ts && git commit -m x'], e2eNotYet);

  // ---- 本番 DB ----
  cases('Bash', 'ask', ['supabase db push', 'npx supabase db push', 'npx -y supabase@latest db push', 'supabase db reset --linked', 'supabase migration up --linked', 'supabase migration repair --status applied 1', 'bash -c "supabase db push"']);
  cases('Bash', null, ['supabase db push --dry-run', 'supabase db push --local', 'supabase db reset', 'supabase migration new add_x', 'supabase start', 'echo "supabase db push"', 'git commit -m "supabase db push を止める"']);
  cases('PowerShell', 'ask', ['supabase.exe db push', 'npx supabase db push']);
  for (const [tool, want] of [['mcp__claude_ai_Supabase__apply_migration', 'ask'], ['mcp__supabase__execute_sql', 'ask'], ['mcp_supabase_apply_migration', 'ask'], ['mcp_supabase_list_tables', null],['mcp__supabase__list_tables', null]]) {
    check(tool, evaluateGuard({ tool, args: {}, cwd: clean })?.decision ?? null, want);
  }

  // ---- Claude Code の入出力 ----
  const run = (script, input) => spawnSync('node', [script], { input, encoding: 'utf8' });
  const cl = (tool_name, tool_input, want, cwd = clean) => {
    const r = run(CL, JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd }));
    const out = r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
    check(`Claude ${tool_name} ${JSON.stringify(tool_input)}`, [r.status, out?.permissionDecision ?? null], [0, want]);
  };
  cl('Read', { file_path: '.env' }, 'deny');
  cl('Bash', { command: 'npm test' }, null);
  cl('Bash', { command: 'supabase db push' }, 'ask');
  const broken = run(CL, '{oops');
  check('Claude くずれた JSON', [broken.status, broken.stdout], [0, '']);

  // ---- Antigravity の入出力 ----
  const ag = (name, args, want) => {
    const r = run(AG, JSON.stringify({ toolCall: { name, args }, workspacePaths: [clean] }));
    const out = JSON.parse(r.stdout);
    check(`Antigravity ${name} ${JSON.stringify(args)}`, [r.status, out.decision ?? null], [0, want]);
  };
  ag('read_file', { Path: '.env' }, 'deny');
  ag('run_command', { CommandLine: 'npm test' }, null);
  ag('run_command', { CommandLine: 'Copy-Item .env.example .env.local' }, null);
  ag('run_command', { CommandLine: 'supabase db push' }, 'force_ask');
  ag('call_mcp_tool', { ServerName: 'supabase', ToolName: 'apply_migration' }, 'force_ask');
  ag('mcp__supabase__apply_migration', {}, 'force_ask');
  ag('mcp_supabase_apply_migration', {}, 'force_ask');
  for (const input of ['', '{oops', 'null', '{}']) {
    const r = run(AG, input);
    check(`Antigravity 入力 ${JSON.stringify(input)}`, [r.status, r.stdout], [0, '{}']);
  }

  // ---- 設定ファイル ----
  const json = (f) => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
  const claude = json('.claude/settings.json').hooks.PreToolUse[0];
  check('settings.json の呼び先', fs.existsSync(claude.hooks[0].args[0].replace('${CLAUDE_PROJECT_DIR}', ROOT)), true);
  const agy = json('.agents/hooks.json')['jandemy-safety-guard'].PreToolUse[0];
  for (const [group, names] of [[claude, ['Bash', 'PowerShell', 'Read', 'Edit', 'Write', 'mcp__claude_ai_Supabase__apply_migration']], [agy, ['run_command', 'read_file', 'write_to_file', 'grep_search', 'call_mcp_tool', 'mcp__supabase__apply_migration', 'mcp_supabase_apply_migration']]]) {
    const matcher = new RegExp(`^(?:${group.matcher})$`);
    for (const n of names) check(`対象 ${n}`, matcher.test(n), true);
  }
  // Antigravity は hooks.json のあるフォルダ（.agents）で、cmd /c（Unix は sh -c）を使って動かす
  const win = process.platform === 'win32';
  const shell = spawnSync(win ? 'cmd' : 'sh', [win ? '/c' : '-c', agy.hooks[0].command], {
    cwd: path.join(ROOT, '.agents'),
    input: JSON.stringify({ toolCall: { name: 'read_file', args: { Path: '.env' } } }),
    encoding: 'utf8',
  });
  check('hooks.json のコマンドをシェル経由で実行', [shell.status, JSON.parse(shell.stdout || '{}').decision ?? null], [0, 'deny']);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(`${passed} PASS / ${failures.length} FAIL`);
if (failures.length) {
  console.log(failures.join('\n'));
  process.exitCode = 1;
}
