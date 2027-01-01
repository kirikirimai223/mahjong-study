// jandemy の安全フックの判定（Claude Code・Antigravity 共通）。ツールごとの入出力の違いは guard-claude.mjs / guard-antigravity.mjs が受け持つ。
// 事故を防ぐための見張りで、わざと回避するコマンドまでは防げない。ファイルや変数ごしの間接的な操作も見えない。
// 元は C:/Projects/.agents/hooks/guard-core.mjs。このリポジトリだけで動くように写したもの。
// 変えたら必ず: node .claude/hooks/test-guard.mjs
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

const deny = (reason) => ({ decision: 'deny', reason });
const ask = (reason) => ({ decision: 'ask', reason });

const R = {
  env: '.env は秘密の置き場所なので、読まない・書かない・コピーしない。「入っているか」は grep -c "^KEY=" .env で数えるだけにする（cp .env.example .env.local はよい）',
  ignored: (c) => `${c} は、Git の対象外のファイル（.env.local・モデルの重みなど）まで消す・動かすので使わない。対象外のファイルを残す git clean -fd や git stash -u を使う`,
  migrate: '本番の DB を変える可能性があるコマンドです。中身と適用先を見せて、いいださんの了承を取ってから',
};

// ---- 秘密ファイル ----

// .env, .env.local, .env.production.local など。process.env や foo.env のような「単語の続き」は除く
const ENV_RE = /(?<![\w])\.env(?:\.[\w-]+)*(?=$|[\s"'`|;&()<>,[\]{}*?:=#\\])/gi;
const isExample = (name) => /^\.env(\.[\w-]+)*\.example$/i.test(name); // .env.local.example なども見本
const mentionsSecret = (s) => (String(s).match(ENV_RE) || []).some((m) => !isExample(m));

const baseName = (p) => String(p).split(/[\\/]/).pop();
function isSecretPath(p) {
  // Windows では「.env.」「.env 」「.env::$DATA」も .env と同じファイルを指す
  const base = baseName(String(p ?? '').trim()).replace(/:.*$/, '').replace(/[. ]+$/, '');
  return /^\.env(\.[\w-]+)*$/i.test(base) && !isExample(base);
}

// ---- コマンドを読む ----

const TEXT = '__TEXT__';

// ファイルやコミット文に入れるだけの長い文章（ヒアドキュメントなど）は、コマンドではないので外す。
// python や bash に渡すものは中身が動くので残す
function dropText(cmd) {
  const runs = /\|\s*&?\s*"?(?:\S*[\\/])?(bash|sh|zsh|python3?|py|node|pwsh|powershell|cmd|iex|invoke-expression|xargs)\b/i;
  return cmd
    .replace(/<<-?[ \t]*(['"]?)(\w+)\1([^\n]*)\n(?:([\s\S]*?)\n)??[ \t]*\2(?=\s|\)|"|$)/g, (all, q, _end, rest, body, at, src) => {
      const before = src.slice(0, at).split(/[;|&\n(]/).pop().trim();
      const plain = /^(cat|tee|git|gh)\b/.test(before) && !runs.test(rest) && (q || !/\$\(|`/.test(body ?? ''));
      return plain ? ` ${TEXT} ${rest}\n` : all;
    })
    .replace(/@(['"])[ \t]*\r?\n([\s\S]*?)\r?\n\1@([^\n]*)/g, (all, q, body, rest, at, src) => {
      const before = src.slice(0, at);
      const plain = !runs.test(rest) && !/(^|\s)-(c|e|command|encodedcommand)\s*$/i.test(before) && (q === "'" || !body.includes('$('));
      return plain ? `${TEXT}${rest}` : all;
    });
}

// 区切り（; | & 改行 かっこ など）ごとの単語の並びに分ける。引用符の中は1つの単語として扱う。
// op は、次の並びとの間にあった区切り（パイプでつながっているかを見るため）
function splitCommand(cmd, shell) {
  const ps = shell === 'powershell';
  const src = cmd.replace(ps ? /`\r?\n/g : /\\\r?\n/g, ' ');
  const segments = [];
  let words = [];
  let word = null;
  let quote = '';
  const endWord = () => { if (word !== null) words.push(word); word = null; };
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1] ?? '';
    // 引用符の前の逃がし文字（bash は \、PowerShell は `）
    if (quote !== "'" && (ps ? ch === '`' : ch === '\\' && /["'`$ ]/.test(next) && !(quote && /[' ]/.test(next)))) {
      word = (word ?? '') + next;
      i++;
    } else if (quote) {
      if (ch === quote) quote = ''; else word += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      word ??= '';
    } else if (ch === '#' && word === null) {
      while (i + 1 < src.length && src[i + 1] !== '\n') i++;
    } else if (ch === '&' && (next === '>' || /[<>]/.test(src[i - 1] ?? ''))) {
      word = (word ?? '') + ch; // 2>&1・>&・&> は出力先の指定で、区切りではない
    } else if (/[;|&\n(){}`]/.test(ch)) {
      endWord();
      const pipeBoth = ch === '|' && next === '&'; // |& は 2>&1 | と同じ
      const op = (ch === '|' || ch === '&') && next === ch ? ch + next : ch;
      if (op.length === 2 || pipeBoth) i++;
      if (words.length) segments.push({ words, op });
      else if (segments.length) segments[segments.length - 1].op += ` ${op}`;
      words = [];
    } else if (/\s/.test(ch)) {
      endWord();
    } else {
      word = (word ?? '') + ch;
    }
  }
  endWord();
  if (words.length) segments.push({ words, op: '' });
  return segments;
}

// 単語の中の $(...) と、bash の `...`。中身はコマンドとして動く
function substitutions(word, shell) {
  const inner = [];
  let rest = '';
  for (let i = 0; i < word.length; i++) {
    if (word.startsWith('$(', i)) {
      let depth = 1;
      let j = i + 2;
      for (; j < word.length && depth; j++) depth += word[j] === '(' ? 1 : word[j] === ')' ? -1 : 0;
      inner.push(word.slice(i + 2, depth ? j : j - 1));
      i = j - 1;
    } else if (word[i] === '`' && shell !== 'powershell' && word.includes('`', i + 1)) {
      const j = word.indexOf('`', i + 1);
      inner.push(word.slice(i + 1, j));
      i = j;
    } else {
      rest += word[i];
    }
  }
  return { inner, rest };
}

const PREFIX = /^(if|then|elif|else|while|until|do|!|time|sudo|command|exec|nohup|-not|[A-Za-z_]\w*=.*)$/i;
const commandName = (words) => baseName(words.find((w) => !PREFIX.test(w)) ?? '').replace(/\.exe$/i, '').toLowerCase();
const isGit = (w) => /(^|[\\/])git(\.exe)?$/i.test(w);
const SHELL = /^(bash|sh|zsh|pwsh|powershell|cmd|eval|iex|invoke-expression)$/;

// 値を次の単語に書く、git 全体のオプション（例：git --git-dir <場所> clean）
const GIT_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source']);

// 出力先の指定（> x・2>/dev/null・2>&1・&> x）を外す。読み込みの < は残す
function withoutOutput(words) {
  const out = [];
  for (let i = 0; i < words.length; i++) {
    const m = words[i].match(/^(?:\d*|&|\*)>{1,2}[|&]?(.*)$/s);
    if (!m) out.push(words[i]);
    else if (!m[1]) i++;
  }
  return out;
}

// 単語の並びから git の呼び出しを全部拾う
function gitCalls(words) {
  const calls = [];
  for (let i = 0; i < words.length; i++) {
    if (!isGit(words[i])) continue;
    const place = []; // どのリポジトリかを決めるオプションだけ
    let dir = '';
    let j = i + 1;
    while (j < words.length && words[j].startsWith('-')) {
      if (/^-C/.test(words[j])) {
        const to = toWindows(words[j].slice(2) || (words[j + 1] ?? ''));
        dir = dir && !path.isAbsolute(to) ? path.join(dir, to) : to;
      } else if (/^--(git-dir|work-tree)$/.test(words[j])) place.push(`${words[j]}=${toWindows(words[j + 1] ?? '')}`);
      else if (/^--(git-dir|work-tree)=/.test(words[j])) place.push(words[j].replace(/=(.*)$/s, (_, p) => `=${toWindows(p)}`));
      j += GIT_VALUE_OPTS.has(words[j]) ? 2 : 1;
    }
    calls.push({ sub: words[j] ?? '', args: withoutOutput(words.slice(j + 1)), dir, place });
  }
  return calls;
}

// Git Bash の /c/... と ~ を Windows の場所に直す
function toWindows(p) {
  return String(p)
    .replace(/^~(?=$|[\\/])/, () => os.homedir())
    .replace(/^\/([a-z])(?=$|\/)/i, (_, d) => `${d.toUpperCase()}:/`);
}

// 説明文だけのオプションの値（コミット文・PRの本文など）を外す。中に $(...) があれば、そこは別に見る
function withoutMessages(words) {
  const gh = commandName(words) === 'gh';
  const call = gh ? null : gitCalls(words)[0];
  if (!gh && !(call && /^(commit|tag|merge|notes|stash)$/.test(call.sub))) return words;
  const opt = gh ? /^(-[btn]|--(body|title|notes|subject))$/ : /^(-[a-zA-Z]*m|--message)$/;
  return words.map((w, i) => (opt.test(words[i - 1] ?? '') || /^--(message|body|title|notes|subject)=/.test(w) ? substitutions(w, '').inner.map((s) => `$(${s})`).join(' ') || TEXT : w));
}

// ---- Git ----

// git clean -x / -X（-n の試し見は通す）と git stash -a / --all
function removesIgnored({ sub, args: all }) {
  const end = all.indexOf('--');
  const args = end < 0 ? all : all.slice(0, end);
  if (sub === 'clean') {
    // -e は残すファイルの指定。e のあとの文字と次の単語は、オプションではなく名前
    const flags = args.filter((w, k) => !/^(-[a-z]*e|--exclude)$/i.test(args[k - 1] ?? '') && /^-[a-z]/i.test(w)).map((w) => w.replace(/e.*$/, '')).join('');
    if (/x/i.test(flags) && !flags.includes('n') && !args.includes('--dry-run')) return 'git clean -x';
  } else if (sub === 'stash' && (!args.length || /^(push|save|-.*)$/.test(args[0]))) {
    // -m のあとの文字と次の単語は、メモの文
    const opts = args.filter((w, k) => !/^(-[a-z]*m|--message)$/i.test(args[k - 1] ?? ''));
    if (opts.includes('--all') || opts.some((w) => /^-[a-z]+/i.test(w) && w.replace(/m.*$/, '').includes('a'))) return 'git stash --all';
  }
  return null;
}

const NOT_TO_COMMIT = [
  { test: (f) => /^\.env(\.|$)/i.test(baseName(f)) && !isExample(baseName(f)), why: '鍵が入る .env ファイルはコミットしない。`git reset` で外す' },
  { test: (f) => /(^|\/)\.claude\/settings\.local\.json$/.test(f), why: '個人の設定ファイル' },
];
const isTest = (f) => /^(test|e2e)\//.test(f); // severity.mjs・check.mjs と同じ基準

function git(cwd, args) {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000, windowsHide: true });
  } catch {
    return '';
  }
}

const placeOf = (call, cwd) => (call.dir ? path.resolve(cwd, call.dir) : cwd);
const repoRoot = (at, place) => git(at, [...place, 'rev-parse', '--show-toplevel']).trim();

// git restore などの対象を { リポジトリ, そこからの相対パス } にする。フォルダなら、その中も全部
function targets(call, cwd) {
  const at = placeOf(call, cwd);
  const root = repoRoot(at, call.place);
  if (!root) return [];
  const prefix = git(at, [...call.place, 'rev-parse', '--show-prefix']).trim();
  return call.args.filter((w) => !w.startsWith('-') && w !== TEXT).map((w) => {
    const p = toWindows(w);
    const rel = (path.isAbsolute(p) ? path.relative(at, p) : p).replace(/\\/g, '/');
    return { root, rel: path.posix.normalize(`${prefix}${rel}`).replace(/\/$/, '') };
  });
}
const covers = (list, root, f) => list.some((t) => t.root === root && (t.rel === '.' || f === t.rel || f.startsWith(`${t.rel}/`)));

// restore / reset / checkout / rm が、どこを戻すか。
// takenOut：ステージから外す（restore --staged・reset・rm --cached だけ）
// discarded：作業中の変更のほうを捨てる（ステージずみのものは、そのままコミットに入る）
function noteUndo(call, state) {
  const end = call.args.indexOf('--');
  const opts = (end < 0 ? call.args : call.args.slice(0, end)).filter((w) => w.startsWith('-'));
  if (opts.some((w) => /^(-p|--patch|--soft)$/.test(w))) return;
  const staged = opts.some((w) => w === '--staged' || /^-[qW]*S/.test(w));
  const worktree = opts.some((w) => w === '--worktree' || /^-[qS]*W/.test(w));
  const list = targets(call, state.cwd);
  if (call.sub === 'reset' || (call.sub === 'restore' && staged)) state.takenOut.push(...list);
  if (call.sub === 'checkout' || (call.sub === 'restore' && (!staged || worktree))) state.discarded.push(...list);
  if (call.sub === 'rm' && opts.includes('--cached')) {
    state.takenOut.push(...list);
    state.discarded.push(...list);
  }
}

// コミットに入るファイル。同じコマンドの前のほうにある、まだ実行されていない操作（git add・git restore など）も見る
function commitHits({ args, dir, place }, state) {
  const at = placeOf({ dir }, state.cwd);
  const root = repoRoot(at, place);
  const out = (f) => covers(state.takenOut, root, f);
  const gone = (f) => covers(state.discarded, root, f);
  const files = new Set();
  const diff = (...more) => git(at, [...place, 'diff', '--name-only', '-z', '--diff-filter=d', ...more]).split('\0').filter(Boolean);
  const put = (list) => list.forEach((f) => files.add(f));

  let all = false;
  const paths = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    if (w === '--') { paths.push(...args.slice(i + 1)); break; }
    if (w === '--dry-run') return [];
    if (w === '--all') all = true;
    else if (/^--(message|file|author|date|template|reuse-message|reedit-message|fixup|squash|trailer|cleanup|pathspec-from-file)$/.test(w)) i++;
    else if (/^-[a-zA-Z]/.test(w)) {
      const k = w.slice(1).search(/[mFCct]/); // ここから先は値（値がくっついていなければ次の単語）
      if ((k < 0 ? w : w.slice(0, k + 1)).includes('a')) all = true;
      if (k >= 0 && k === w.length - 2) i++;
    } else if (!w.startsWith('-') && !/^\d*[<>]/.test(w) && w !== TEXT) paths.push(w);
  }
  put(diff('--cached').filter((f) => !out(f)));
  // -a は、ステージから外しただけの変更も、もう一度入れる
  if (all) put([...diff(), ...diff('--cached', '--diff-filter=M').filter(out)].filter((f) => !gone(f)));
  if (paths.length) put(diff('HEAD', '--', ...paths).filter((f) => !gone(f)));
  for (const a of state.adds) {
    if (a.call.args.some((w) => /^(-[a-z]*[pie]|--(patch|interactive|edit))$/.test(w))) continue;
    const listed = git(placeOf(a.call, a.cwd), [...a.call.place, 'add', '--dry-run', ...a.call.args.filter((w) => !/^\d*[<>]/.test(w))]);
    put([...listed.matchAll(/^add '(.*)'$/gm)].map((m) => m[1]).filter((f) => !out(f) && !covers(a.discarded, root, f)));
  }

  // test/・e2e/ のファイルが消える（外へ移すのも含む）コミットを止める
  const removed = new Set();
  const deletions = (...more) => {
    const list = git(at, [...place, 'diff', '--name-status', '-z', '-M', ...more]).split('\0').filter(Boolean);
    const found = [];
    for (let i = 0; i < list.length;) {
      const status = list[i++];
      const from = list[i++];
      const to = /^[RC]/.test(status) ? list[i++] : '';
      if (isTest(from) && (status === 'D' || (status.startsWith('R') && !isTest(to)))) found.push(from);
    }
    return found;
  };
  deletions('--cached').filter((f) => !out(f)).forEach((f) => removed.add(f));
  if (all) deletions('HEAD').forEach((f) => removed.add(f));
  if (paths.length) deletions('HEAD', '--', ...paths).forEach((f) => removed.add(f));
  // 同じコマンドの前のほうにある git rm・git mv と git add（削除を拾う）
  for (const t of state.removals) {
    if (t.root !== root) continue;
    git(root, [...place, 'ls-files', '-z', '--', t.rel]).split('\0').filter(isTest).forEach((f) => removed.add(f));
  }
  for (const a of state.adds) {
    const listed = git(placeOf(a.call, a.cwd), [...a.call.place, 'add', '--dry-run', ...a.call.args.filter((w) => !/^\d*[<>]/.test(w))]);
    for (const m of listed.matchAll(/^remove '(.*)'$/gm)) if (isTest(m[1])) removed.add(m[1]);
  }
  return [
    ...[...files].flatMap((f) => NOT_TO_COMMIT.filter((b) => b.test(f)).map((b) => `${f}（${b.why}）`)),
    ...[...removed].map((f) => `${f}（テストは消さない決まり。必要なら、いいださんに相談する）`),
  ];
}

// ---- .env に触れるコマンド ----

// ファイル名や数だけを受け取る、パイプの続き。xargs cat や Get-Content は中身を読むので入れない
const PIPE_OK = /^(wc|head|tail|sort|uniq|tr|cut|grep|measure(-object)?|select(-object)?|sort-object|where-object|out-null|out-string|format-table|format-list|ft|fl)$/;
const NAME_ONLY = /^(test|\[|\[\[|test-path|ls|dir|gci|get-childitem|echo|printf|write-host|write-output)$/;

// さがすコマンドごとの違い。value は値をとる1文字のオプション、quiet は中身を出さない1文字のオプション
// （大文字の -C は前後の行を表示、rg の -L はリンクをたどる、なので「数えるだけ」ではない）
const SEARCH = {
  grep: { value: /[efABCmdD]/, quiet: /[cqlL]/ },
  git: { value: /[efABCm]/, quiet: /[cqlL]/ },
  rg: { value: /[efgABCmdtTrjEM]/, quiet: /[cql]/ },
};
const LONG_VALUE = /^--(exclude|exclude-dir|exclude-from|max-count|context|after-context|before-context|label|binary-files|directories|devices|max-depth|threads|type|type-not|type-add|type-clear|replace|encoding|engine|max-columns|max-filesize|sort|sortr|colors|ignore-file|pre|pre-glob|path-separator|context-separator)$/;

// 中身を出さない（数える・名前だけ）か、どのファイルを読むか。さがす言葉は files に入れない
function searchInfo(words, name) {
  const kind = SEARCH[name] ?? SEARCH.grep;
  const args = name === 'git' ? gitCalls(words)[0].args : withoutOutput(words.slice(words.findIndex((w) => !PREFIX.test(w)) + 1));
  const isExclude = (g) => /^(!|:[!^]|:\(exclude\))/.test(g);
  let quiet = false;
  let hasPattern = false;
  const rest = [];
  const picked = []; // オプションで指したファイル（-f・--include・-g など）
  for (let i = 0; i < args.length; i++) {
    const w = args[i];
    const long = w.match(/^--(regexp|file|include|glob|iglob)(?:=(.*))?$/s);
    if (w === '--') { rest.push(...args.slice(i + 1)); break; }
    if (/^--(count|count-matches|quiet|silent|files-with-matches|files-without-match|name-only)$/.test(w)) quiet = true;
    else if (name === 'rg' && w === '--files') { quiet = true; hasPattern = true; }
    else if (long) {
      const value = long[2] ?? args[++i] ?? '';
      if (/^(regexp|file)$/.test(long[1])) hasPattern = true;
      if (long[1] !== 'regexp') picked.push(value);
    } else if (LONG_VALUE.test(w) || (name === 'rg' && w === '--color')) i++;
    else if (/^-[a-zA-Z0-9]/.test(w)) {
      const k = w.slice(1).search(kind.value);
      const flags = k < 0 ? w : w.slice(0, k + 1);
      if (kind.quiet.test(flags)) quiet = true;
      if (k >= 0) {
        if (/[ef]/.test(w[k + 1])) hasPattern = true;
        if (/[fg]/.test(w[k + 1])) picked.push(w.slice(k + 2) || args[i + 1] || '');
        if (k === w.length - 2) i++;
      }
    } else if (!w.startsWith('--')) rest.push(w);
  }
  return { quiet, files: [...picked, ...(hasPattern ? rest : rest.slice(1))].filter((f) => !isExclude(f)) };
}

// .env.example → .env.local（同じフォルダ）のコピーだけ。-f / -Force を付けた形は通さない。
// 付けなくても cp は上書きするので、今ある .env.local を残すには cp -n を使う
function isExampleCopy(words) {
  const [cmd, ...args] = withoutOutput(words);
  if (!/^(cp|copy|copy-item|cpi)$/i.test(baseName(cmd).replace(/\.exe$/i, ''))) return false;
  const files = args.filter((w) => !/^-([niv]+|-no-clobber|path|literalpath|destination)$/i.test(w));
  if (files.length !== 2 || files.some((w) => /[<>$*?]/.test(w))) return false;
  const named = args.findIndex((w) => /^-destination$/i.test(w));
  const dst = named >= 0 ? args[named + 1] : files[1];
  const src = files.find((w) => w !== dst);
  const dirOf = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '').split('/').slice(0, -1).join('/');
  return !!src && isExample(baseName(src)) && /^\.env\.local$/i.test(baseName(dst)) && dirOf(src) === dirOf(dst);
}

function touchesEnv(segments, k) {
  const { rest: words, name } = segments[k];
  if (!words.some(mentionsSecret)) return false;
  // .env への書き込み
  for (let i = 0; i < words.length; i++) {
    const m = words[i].match(/>{1,2}[|&]?([^>]*)$/);
    if (m && mentionsSecret(m[1] || words[i + 1] || '')) return true;
  }
  if (isExampleCopy(words)) return false;
  if (/^([ef]?grep|rg)$/.test(name) || (name === 'git' && gitCalls(words)[0]?.sub === 'grep')) {
    const { quiet, files } = searchInfo(words, name);
    if (!quiet) return files.some(mentionsSecret); // さがす言葉に .env と書いただけなら通す
  } else if (!NAME_ONLY.test(name)) {
    return true;
  }
  // 見つけた名前を、中身を読むコマンドへ渡していないか
  for (let i = k; i + 1 < segments.length; i++) {
    const ops = segments[i].op.split(' ');
    if (!ops.includes('|') && (i === k || ops.some((o) => /^(;|\n|&&|\|\||&)$/.test(o)))) break;
    if (!PIPE_OK.test(segments[i + 1].name)) return true;
  }
  return false;
}

// ---- 本番 DB を変えるコマンド ----

const READER = /^(cat|type|get-content|gc|ls|dir|gci|get-childitem|head|tail|less|more|grep|egrep|fgrep|rg|select-string|sls|findstr|wc|diff|echo|printf|write-host|write-output|git|gh|code|test|\[|test-path)$/;

// supabase db push など、リンク先（本番）の DB を変えるもの。--local と --dry-run は通す
function migrates({ rest, name }) {
  if (READER.test(name)) return false;
  const at = rest.findIndex((w) => /^supabase(@[\w.-]+)?(\.(exe|cmd|ps1))?$/i.test(baseName(w)));
  if (at < 0) return false;
  const args = rest.slice(at + 1).map((w) => w.toLowerCase());
  if (args.includes('--dry-run') || args.includes('--local')) return false;
  const has = (a, b) => args.some((w, i) => w === a && args[i + 1] === b);
  const remote = args.some((w) => /^--(linked|db-url)(=|$)/.test(w));
  return has('db', 'push') || has('migration', 'repair') || ((has('db', 'reset') || has('migration', 'up')) && remote);
}

// ---- まとめ ----

// found に deny / ask をためる。state.cwd は cd で動いた先
function scanCommand(cmd, shell, state, found, depth = 0) {
  if (depth > 5) return;
  const segments = splitCommand(dropText(cmd), shell).map(({ words: raw, op }) => {
    const words = withoutMessages(raw);
    const name = commandName(words);
    const inner = [];
    const rest = words.map((w, i) => {
      const sub = substitutions(w, shell);
      inner.push(...sub.inner.map((text) => ({ text, shell })));
      // bash -c "..." の中のコマンドも見る
      const code = /^(-[a-z]*c|-command|\/{1,2}c|eval|iex|invoke-expression)$/i.test(words[i - 1] ?? '') && !words.slice(0, i).some(isGit);
      if (code && /\s/.test(w)) {
        inner.push({ text: w, shell: /^(pwsh|powershell|iex|invoke-expression)$/.test(name) ? 'powershell' : 'bash' });
        if (SHELL.test(name)) return '';
      }
      return sub.rest;
    });
    return { words, rest, name, op, inner };
  });

  segments.forEach((seg, k) => {
    for (const { text, shell: sh } of seg.inner) scanCommand(text, sh, state, found, depth + 1);

    if (touchesEnv(segments, k)) found.push(deny(R.env));
    if (migrates(seg)) found.push(ask(R.migrate));

    if (/^(cd|chdir|pushd|sl|set-location|push-location)$/.test(seg.name)) {
      const to = seg.words.slice(1).find((w) => !/^-|^\/d$/i.test(w));
      if (to && !/[$%*]/.test(to)) state.cwd = path.resolve(state.cwd, toWindows(to));
    }
    for (const call of gitCalls(seg.words)) {
      const risky = removesIgnored(call);
      if (risky) found.push(deny(R.ignored(risky)));
      if (call.sub === 'add') {
        state.adds.push({ call, cwd: state.cwd, discarded: [...state.discarded] });
        state.takenOut = [];
      }
      if (/^(restore|reset|checkout|rm)$/.test(call.sub)) noteUndo(call, state);
      if (call.sub === 'rm') state.removals.push(...targets(call, state.cwd));
      if (call.sub === 'mv' && !call.args.some((w) => w === '--dry-run' || /^-[fkv]*n/.test(w))) {
        // 最後が移す先。テストのフォルダの外へ移すなら、元は消えるのと同じ
        const from = targets(call, state.cwd);
        const to = from.pop();
        if (to && !isTest(`${to.rel}/`)) state.removals.push(...from);
      }
      if (call.sub === 'commit') {
        const hits = commitHits(call, state);
        if (hits.length) found.push(deny(`コミットを止めました。入れてはいけないファイル：${[...new Set(hits)].join('、')}`));
      }
    }
  });
}

/**
 * 操作してよいかを判定する。問題がなければ null。
 * tool は Claude Code の呼び方（Bash / PowerShell / Read / Edit / Write / NotebookEdit / Grep / Glob / mcp__…）にそろえて渡す。
 * file_path・path は配列でもよい（1つでも危なければ止める）。
 * ファイルは変えない（コミットの確認のため git を読むだけで呼ぶ）。
 * @returns {{decision: 'deny'|'ask', reason: string} | null}
 */
export function evaluateGuard({ tool = '', args = {}, cwd = process.cwd() } = {}) {
  args ??= {};
  if (/^mcp__?.*supabase.*__?(apply_migration|execute_sql|merge_branch|rebase_branch|reset_branch|deploy_edge_function)$/i.test(tool)) return ask(R.migrate);

  if (tool === 'Bash' || tool === 'PowerShell') {
    const found = [];
    scanCommand(String(args.command ?? ''), tool === 'PowerShell' ? 'powershell' : 'bash', { cwd: toWindows(cwd || process.cwd()), adds: [], takenOut: [], discarded: [], removals: [] }, found);
    return found.find((f) => f.decision === 'deny') ?? found[0] ?? null;
  }

  const paths = [args.file_path, args.notebook_path, args.path].flat().filter(Boolean).map(String);
  const globs = [args.glob, tool === 'Glob' ? args.pattern : ''].flat().filter((g) => g && !String(g).startsWith('!')).map(String);
  // 名前や数だけなら中身は出ない
  if (tool === 'Grep') {
    return args.output_mode === 'content' && (paths.some(isSecretPath) || globs.some(mentionsSecret)) ? deny(R.env) : null;
  }
  if (tool !== 'Glob' && tool !== 'LS' && paths.some(isSecretPath)) return deny(R.env);
  return null;
}
