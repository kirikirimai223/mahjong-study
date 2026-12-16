#!/usr/bin/env node
// 改善点報告書（Markdown）を GitHub の issue に分けて登録する。
//   pbpaste | npm run report:issues                 … 登録して、Claude に実装させる（「実装して」ラベル）
//   pbpaste | npm run report:issues -- --dry-run     … 登録せずに、何が作られるかだけ見る
//   pbpaste | npm run report:issues -- --no-implement … 登録だけ（実装は後で自分でラベルを付ける）
// 使うには GitHub CLI（gh）でログイン済みであること（gh auth login）。
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { LABEL_IMPLEMENT, LABEL_REPORT, parseReport } from './severity.mjs'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const implement = !args.includes('--no-implement')

const text = readFileSync(0, 'utf8')
const items = parseReport(text)
if (items.length === 0) {
  console.error('「## [重度] タイトル」「## [軽度] タイトル」の見出しが見つかりませんでした。報告書の形は docs/automation.md を見てください。')
  process.exit(1)
}

const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })

// 同じタイトルの issue がまだ開いていれば作らない（同じ報告書を二度貼ったとき用）
const open = dryRun
  ? new Set()
  : new Set(JSON.parse(gh('api', 'repos/{owner}/{repo}/issues?state=open&per_page=100', '--jq', '[.[].title]')))

let made = 0
for (const it of items) {
  const labels = [it.severity, LABEL_REPORT, ...(implement ? [LABEL_IMPLEMENT] : [])]
  if (open.has(it.title)) {
    console.log(`- とばす（同じタイトルの issue が開いている）: ${it.title}`)
    continue
  }
  const body = `${it.body}\n\n---\n_改善点報告書から自動で登録（重度／軽度: ${it.severity}）_`
  if (dryRun) {
    console.log(`\n[${labels.join(', ')}] ${it.title}\n${body}`)
    continue
  }
  const url = gh(
    'api', 'repos/{owner}/{repo}/issues',
    '-f', `title=${it.title}`,
    '-f', `body=${body}`,
    ...labels.flatMap((l) => ['-f', `labels[]=${l}`]),
    '--jq', '.html_url',
  ).trim()
  made++
  console.log(`- ${it.severity} ${it.title}\n  ${url}`)
}
console.log(dryRun ? `\n（試しに表示しただけ。${items.length}件）` : `\n${made}件を登録しました。${implement ? 'Claude が順に実装して PR を作ります。' : ''}`)
