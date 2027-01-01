// Antigravity の PreToolUse 用。.agents/hooks.json から呼ばれる。
// 仕様: Antigravity の agy-customizations/docs/hooks.md
// ゼロ以外の終了や、形のくずれた JSON は「素通り」になる。だから必ず終了コード0で、JSON を1つだけ stdout に出す。
// {} は「このフックからは何も言わない」。Antigravity 自身の許可の確認は、そのまま働く（2027-01-02 に実機で確認）。
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const COMMAND = new Set(['run_command', 'shell_exec', 'send_command_input']);
const GREP = new Set(['grep_search', 'code_search']);
const LIST = new Set(['list_dir', 'list_directory', 'find_by_name', 'find']);

// 引数の名前は版で変わる（read_file は Path、view_file は AbsolutePath など）ので、大文字小文字と _ を無視して探す
function pick(args, ...names) {
  for (const [k, v] of Object.entries(args)) {
    if (names.includes(k.replace(/_/g, '').toLowerCase()) && v != null && v !== '') return v;
  }
  return undefined;
}

function toPath(v) {
  const s = String(v ?? '');
  if (!/^file:\/\//i.test(s)) return s;
  const plain = s.replace(/^file:\/\/\/?/i, '');
  try { return decodeURIComponent(plain); } catch { return plain; }
}

const PATH_KEYS = ['path', 'absolutepath', 'targetfile', 'filepath', 'file', 'notebookpath', 'uri', 'searchpath', 'searchdirectory', 'directorypath'];

// 場所を表す引数を全部集める。配列なら中身も全部（paths のような複数形の名前も見る）
function allPaths(args) {
  return Object.entries(args)
    .filter(([k]) => PATH_KEYS.includes(k.replace(/_/g, '').toLowerCase().replace(/s$/, '')))
    .flatMap(([, v]) => [v].flat(Infinity))
    .map(toPath)
    .filter(Boolean);
}

export function normalize(input) {
  const name = String(input?.toolCall?.name ?? '');
  const a = input?.toolCall?.args ?? {};
  const cwd = toPath(pick(a, 'cwd')) || input?.cwd || input?.workspacePaths?.[0] || process.cwd();
  const file = allPaths(a);

  if (name === 'call_mcp_tool' || name === 'mcp_tool') {
    return { tool: `mcp__${pick(a, 'servername', 'server') ?? ''}__${pick(a, 'toolname', 'tool') ?? ''}`, args: {}, cwd };
  }
  // mcp__server__tool と mcp_server_tool の両方
  if (/^mcp_/.test(name)) return { tool: name, args: {}, cwd };
  // Windows の Antigravity は PowerShell でコマンドを動かす
  if (COMMAND.has(name)) return { tool: process.platform === 'win32' ? 'PowerShell' : 'Bash', args: { command: pick(a, 'commandline', 'command', 'input') ?? '' }, cwd };
  // 数えるだけの指定がないので、いつも中身を出すものとして見る
  if (GREP.has(name)) return { tool: 'Grep', args: { path: file, glob: pick(a, 'includes', 'include', 'glob'), output_mode: 'content' }, cwd };
  if (LIST.has(name)) return { tool: 'Glob', args: { path: file, pattern: pick(a, 'pattern') }, cwd };
  return { tool: /^(read|view)_/.test(name) ? 'Read' : 'Write', args: { file_path: file }, cwd };
}

// 直接実行されたか（import されただけなら、標準入力を読まない）。
// 見分けられないときは、見張りが黙って止まらないように「直接実行」とみなす
function isMain() {
  if (!process.argv[1]) return false;
  try {
    const real = (p) => fs.realpathSync.native(p).toLowerCase();
    return real(process.argv[1]) === real(fileURLToPath(import.meta.url));
  } catch {
    return true;
  }
}

if (isMain()) {
  let out = {};
  try {
    const { evaluateGuard } = await import('./guard-core.mjs');
    const input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    const hit = evaluateGuard(normalize(input));
    // Antigravity の ask は、前に選んだ「常に許可」が効いてしまう。本番 DB の操作は毎回きくので force_ask にする
    if (hit) out = { decision: hit.decision === 'ask' ? 'force_ask' : hit.decision, reason: hit.reason };
  } catch (e) {
    process.stderr.write(`jandemy-safety-guard: 判定できませんでした（${e?.message ?? e}）\n`);
  }
  process.stdout.write(JSON.stringify(out), () => { process.exitCode = 0; });
}
