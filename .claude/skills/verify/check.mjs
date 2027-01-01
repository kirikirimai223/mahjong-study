#!/usr/bin/env node
// コミット・PRの前の確認。使い方: node .claude/skills/verify/check.mjs [--full] [baseRef]（既定は origin/main）
// 読むだけ（--full の build が dist/ を作るのを除く）。見つけた鍵やアドレスの値は表示しない。
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { classifyFiles } = await import(pathToFileURL(path.join(ROOT, 'scripts/automation/severity.mjs')).href);

const argv = process.argv.slice(2);
const full = argv.includes('--full');
const baseRef = argv.find((a) => !a.startsWith('-')) ?? 'origin/main';

const count = { OK: 0, NG: 0, 要確認: 0, スキップ: 0 };
function say(kind, text) {
  count[kind]++;
  console.log(`[${kind}] ${text}`);
}

const git = (...a) => execFileSync('git', ['-c', 'core.quotepath=false', ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const split = (s) => s.split('\0').filter(Boolean);

// ---- ① 変更ファイルと重度の判定 ----

let base;
try {
  base = git('merge-base', baseRef, 'HEAD').trim();
} catch {
  console.log(`[NG] くらべる元「${baseRef}」が見つかりません。git fetch origin してください`);
  process.exit(1);
}

const STATUS = { A: 'added', D: 'removed', R: 'renamed', C: 'added' };
const files = [];
const names = split(git('diff', '--name-status', '-z', '-M', base));
for (let i = 0; i < names.length;) {
  const status = names[i++][0];
  const from = names[i++];
  const renamed = status === 'R' || status === 'C';
  files.push({ filename: renamed ? names[i++] : from, previous_filename: status === 'R' ? from : undefined, status: STATUS[status] ?? 'modified' });
}
const nums = split(git('diff', '--numstat', '-z', '-M', base));
for (let i = 0; i < nums.length; i++) {
  let [add, del, name] = nums[i].split('\t');
  if (!name) {
    i += 2; // 名前変更は「数, 元, 先」の3つに分かれる
    name = nums[i];
  }
  const f = files.find((x) => x.filename === name);
  if (f) Object.assign(f, { additions: Number(add) || 0, deletions: Number(del) || 0 });
}
const untracked = split(git('ls-files', '-z', '--others', '--exclude-standard')).filter((f) => !f.includes('__pycache__/'));
for (const filename of untracked) {
  const body = fs.readFileSync(path.join(ROOT, filename));
  const lines = !body.length || body.includes(0) ? 0 : body.toString('utf8').split(/\r?\n/).length - (body.at(-1) === 10 ? 1 : 0);
  files.push({ filename, status: 'added', additions: lines, deletions: 0 });
}

console.log(`変更ファイル ${files.length}件（${baseRef} との差。コミット前の変更と未追跡も含む）`);
for (const f of files) console.log(`  ${f.status.padEnd(8)} ${f.filename}  +${f.additions ?? 0} -${f.deletions ?? 0}`);

const { severe, reasons } = classifyFiles(files);
const isTest = (f) => /^(test|e2e)\//.test(f);
// test/・e2e/ の外へ移す（git mv）のも、削除と同じ
const deletedTests = files
  .filter((f) => (f.status === 'removed' && isTest(f.filename)) || (f.status === 'renamed' && isTest(f.previous_filename) && !isTest(f.filename)))
  .map((f) => (f.previous_filename ? `${f.previous_filename} → ${f.filename}` : f.filename));
for (const f of deletedTests) say('NG', `テストが削除されています: ${f}`);
for (const r of reasons) say('要確認', `重度（人のレビューが必要）: ${r}`);
if (!severe) say('OK', '軽度の範囲（守るファイル・300行超え・テストの削除なし）');

// ---- ② 秘密の混入 ----

const SECRETS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, '秘密鍵'],
  [/\b(sk-[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{10,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|xox[baprs]-[A-Za-z0-9-]{10,})/, 'APIキー・トークン'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, 'トークン（JWT）'],
  [/[A-Za-z0-9._%+-]+@(?!(?:[\w-]+\.)*(?:example\.(?:com|org|net)|invalid|test|anthropic\.com|users\.noreply\.github\.com)\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b(?!\/)/, 'メールアドレス'],
];
// 画像の「@2x.png」などはアドレスではない
const notAddress = (s) => s.replace(/@[1-9]x\.(png|jpe?g|webp|svg)\b/gi, '');

let leaks = 0;
for (const f of files.filter((x) => x.status !== 'removed')) {
  const name = path.posix.basename(f.filename);
  if (/^\.env(\.|$)/i.test(name) && !/\.example$/i.test(name)) {
    say('NG', `.env ファイルが変更に入っています: ${f.filename}`);
    leaks++;
    continue;
  }
  const full_ = path.join(ROOT, f.filename);
  if (!fs.existsSync(full_) || !fs.statSync(full_).isFile()) continue;
  const body = fs.readFileSync(full_);
  if (body.includes(0)) continue;
  // 今回足した行は NG、前からある行は 要確認
  const added = untracked.includes(f.filename)
    ? null
    : new Set(git('diff', '-U0', '-M', base, '--', ...[f.previous_filename, f.filename].filter(Boolean)).split(/\r?\n/).filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)));
  body.toString('utf8').split(/\r?\n/).forEach((line, n) => {
    for (const [re, what] of SECRETS) {
      if (!re.test(notAddress(line))) continue;
      leaks++;
      say(!added || added.has(line) ? 'NG' : '要確認', `${what}らしきもの: ${f.filename}:${n + 1}（値は表示しません）`);
    }
  });
}
if (!leaks) say('OK', '変更ファイルに .env・鍵・トークン・メールアドレスは見つかりません');

// ---- ③④⑤ lint・テスト・ビルド ----

const hasModules = fs.existsSync(path.join(ROOT, 'node_modules'));
function run(label, command) {
  console.log(`\n$ ${command}`);
  const r = spawnSync(command, { cwd: ROOT, stdio: 'inherit', shell: true });
  console.log('');
  say(r.status === 0 ? 'OK' : 'NG', r.status === 0 ? label : `${label} が失敗しました（終了コード ${r.status ?? r.signal}）`);
}

if (!hasModules) {
  say('スキップ', `node_modules がないので lint・テスト${full ? '・ビルド' : ''}を飛ばしました。npm ci してから、もう一度`);
} else {
  run('npm run lint', 'npm run lint');
  if (fs.existsSync(path.join(ROOT, '.env.local'))) run('npm test', 'npm test');
  else say('スキップ', 'npm test: cp .env.example .env.local が必要です（このスクリプトは作りません）');
  if (full) run('npm run build', 'npm run build');
}
if (!full) say('スキップ', 'npm run build は --full を付けたときだけ');

console.log(`\n結果：OK ${count.OK}・NG ${count.NG}・要確認 ${count.要確認}・スキップ ${count.スキップ}`);
process.exitCode = count.NG > 0 ? 1 : 0;
