#!/usr/bin/env node
// 自動マージの見張り（.github/workflows/auto-merge.yml から動く。main 側のこのファイルが使われる）。
//   MODE=label … PR が開かれた・更新された・ラベルが変わったとき
//     - 「軽度」でも守るファイル（severity.mjs の GUARDED）に触れていたら「重度」に切り替えてコメント
//     - 「重度」なら持ち主にレビューを頼む
//   MODE=merge … CI が成功したとき（HEAD_SHA はその CI が試したコミット）
//     - 「軽度」のままで、下書きでなく、作ったのが Claude か持ち主で、CI が試したコミットが PR の最新なら、
//       もう一度ファイルを確かめてからマージする（そのコミットを指定するので、後から積まれた変更は入らない）
// 重度／軽度のどちらのラベルも無い PR には何もしない。
import { execFileSync } from 'node:child_process'
import { LABEL_MINOR, LABEL_SEVERE, classifyFiles, severityFromLabels } from './severity.mjs'

const { REPO, PR, OWNER, MODE = 'label', HEAD_SHA } = process.env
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
if (MODE === 'merge') {
  const why = []
  if (severity !== LABEL_MINOR) why.push(severity)
  if (pr.state !== 'open') why.push('閉じている')
  if (pr.draft) why.push('下書き')
  if (!ALLOWED_AUTHORS.has(author)) why.push(`作成者 ${author}`)
  if (pr.head.sha !== HEAD_SHA) why.push('CI の後に新しいコミットがある')
  if (why.length) {
    console.log(`マージしない（${why.join('・')}）`)
  } else {
    gh('api', '-X', 'PUT', `repos/${REPO}/pulls/${PR}/merge`, '-f', 'merge_method=squash', '-f', `sha=${HEAD_SHA}`)
    console.log('軽度・CI 成功: マージした')
  }
} else if (severity === LABEL_SEVERE && author !== OWNER && !pr.requested_reviewers.some((u) => u.login === OWNER)) {
  try {
    gh('api', `repos/${REPO}/pulls/${PR}/requested_reviewers`, '-f', `reviewers[]=${OWNER}`)
  } catch {
    console.log('レビュー依頼はできなかった（続ける）')
  }
}
