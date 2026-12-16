#!/usr/bin/env node
// 自動マージの見張り（.github/workflows/auto-merge.yml から動く。main 側のこのファイルが使われる）。
// - 「軽度」の PR でも、守るファイル（severity.mjs の GUARDED）に触れていたら「重度」に切り替える
// - 「軽度」のままで、作ったのが Claude かリポジトリの持ち主なら、GitHub の自動マージを有効にする
//   （実際のマージは必須チェック CI が通ったときに GitHub が行う）
// - 「重度」なら自動マージを外し、持ち主にレビューを頼む
// 重度／軽度のどちらのラベルも無い PR には何もしない。
import { execFileSync } from 'node:child_process'
import { LABEL_MINOR, LABEL_SEVERE, classifyFiles, severityFromLabels } from './severity.mjs'

const { REPO, PR, OWNER } = process.env
const ALLOWED_AUTHORS = new Set(['claude[bot]', OWNER])
const MARK = '<!-- jandemy-auto-merge-guard -->'

const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
const api = (path, ...a) => JSON.parse(gh('api', path, ...a) || 'null')

const pr = api(`repos/${REPO}/pulls/${PR}`)
const labels = pr.labels.map((l) => l.name)
if (!labels.includes(LABEL_MINOR) && !labels.includes(LABEL_SEVERE)) {
  console.log('重度／軽度のラベルが無いので何もしない')
  process.exit(0)
}

const files = []
for (let page = 1; ; page++) {
  const got = api(`repos/${REPO}/pulls/${PR}/files?per_page=100&page=${page}`)
  files.push(...got)
  if (got.length < 100) break
}
const { severe, reasons } = classifyFiles(files)

function comment(text) {
  const body = `${MARK}\n${text}`
  const comments = api(`repos/${REPO}/issues/${PR}/comments?per_page=100`)
  const mine = comments.find((c) => c.body?.startsWith(MARK))
  if (mine) gh('api', '-X', 'PATCH', `repos/${REPO}/issues/comments/${mine.id}`, '-f', `body=${body}`)
  else gh('api', `repos/${REPO}/issues/${PR}/comments`, '-f', `body=${body}`)
}

let severity = severityFromLabels(labels)
if (severity === LABEL_MINOR && severe) {
  gh('api', '-X', 'DELETE', `repos/${REPO}/issues/${PR}/labels/${encodeURIComponent(LABEL_MINOR)}`)
  gh('api', `repos/${REPO}/issues/${PR}/labels`, '-f', `labels[]=${LABEL_SEVERE}`)
  severity = LABEL_SEVERE
  comment(`「軽度」でしたが、次の理由で「重度」に切り替えました。自動マージはせず、人のレビューを待ちます。\n\n${reasons.map((r) => `- ${r}`).join('\n')}`)
}

const author = pr.user.login
// 必須チェック（CI の check）がルールセットで main に掛かっていないと、GitHub の自動マージは
// テストを待たずにすぐマージしてしまう。その場合は自動マージを有効にしない。
const rules = api(`repos/${REPO}/rules/branches/${encodeURIComponent(pr.base.ref)}`)
const ciRequired = rules.some(
  (r) => r.type === 'required_status_checks' && r.parameters?.required_status_checks?.some((c) => c.context === 'check'),
)
if (severity === LABEL_MINOR && !ciRequired) {
  comment(`軽度ですが、${pr.base.ref} に必須チェック「check」（CI）が設定されていないため、自動マージはしません。設定の手順は docs/automation.md にあります。`)
  console.log('必須チェックが無いので自動マージしない')
} else if (severity === LABEL_MINOR && !pr.draft && ALLOWED_AUTHORS.has(author)) {
  gh('pr', 'merge', String(PR), '--repo', REPO, '--auto', '--squash')
  console.log('軽度: 自動マージを有効にした（CI が通ればマージされる）')
} else {
  if (pr.auto_merge) gh('pr', 'merge', String(PR), '--repo', REPO, '--disable-auto')
  if (severity === LABEL_SEVERE && author !== OWNER && !pr.requested_reviewers.some((u) => u.login === OWNER)) {
    try {
      gh('api', `repos/${REPO}/pulls/${PR}/requested_reviewers`, '-f', `reviewers[]=${OWNER}`)
    } catch {
      console.log('レビュー依頼はできなかった（続ける）')
    }
  }
  console.log(`自動マージしない（${severity}${pr.draft ? '・下書き' : ''}・作成者 ${author}）`)
}
