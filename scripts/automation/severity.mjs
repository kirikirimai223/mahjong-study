// 改善の重度／軽度を決めるルール。自動マージの見張り（.github/workflows/auto-merge.yml）と
// 報告書→issue化（scripts/automation/report-to-issues.mjs）の両方がここを使う。
// ルールを変えるときは docs/automation.md の「重度／軽度の決め方」も直す。

export const LABEL_SEVERE = '重度'
export const LABEL_MINOR = '軽度'
export const LABEL_IMPLEMENT = '実装して'
export const LABEL_REPORT = '改善報告'

/** 触れたら必ず人のレビューに回すファイル（理由つき） */
export const GUARDED = [
  [/^supabase\//, 'データベース（テーブル・権限）'],
  [/^api\//, 'サーバー側の処理（api/）'],
  [/^src\/lib\/(auth\.tsx|supabase\.ts|data\.ts)$/, 'ログイン・権限・保存の処理'],
  [/^src\/core\//, '牌譜の変換・補完の中核ロジック'],
  [/^src\/editor\//, '牌譜エディタ（記録が壊れうる）'],
  [/^public\/(sw\.js|manifest\.webmanifest)$/, 'ホーム画面アプリ・オフラインの動き'],
  [/^(package\.json|package-lock\.json)$/, '依存パッケージ'],
  [/^(vercel\.json|vite\.config\.ts|tsconfig[^/]*\.json|\.oxlintrc\.json)$/, 'ビルド・配信の設定'],
  [/^\.github\//, 'GitHub の自動化'],
  [/^scripts\/automation\//, '自動化のルール'],
  [/^(CLAUDE|AGENTS)\.md$/, 'エージェントへの指示'],
  [/(^|\/)\.(claude|agents)\//, 'AI の安全フック・スキル'],
  [/(^|\/)\.env/, '環境変数'],
]

/** 変更行数（追加＋削除）がこれを超えたら重度 */
export const MAX_MINOR_LINES = 300

/**
 * PR の変更ファイルから、軽度のままでよいかを判定する。
 * @param {{filename: string, status?: string, previous_filename?: string, additions?: number, deletions?: number}[]} files
 * @returns {{severe: boolean, reasons: string[]}}
 */
export function classifyFiles(files) {
  const reasons = new Set()
  let lines = 0
  for (const f of files) {
    lines += (f.additions ?? 0) + (f.deletions ?? 0)
    for (const name of [f.filename, f.previous_filename].filter(Boolean)) {
      for (const [re, why] of GUARDED) if (re.test(name)) reasons.add(`${why}: ${name}`)
    }
    if ((f.status === 'removed' || f.status === 'renamed') && /^(test|e2e)\//.test(f.previous_filename ?? f.filename)) {
      reasons.add(`テストの削除・移動: ${f.previous_filename ?? f.filename}`)
    }
  }
  if (lines > MAX_MINOR_LINES) reasons.add(`変更が大きい（${lines}行 > ${MAX_MINOR_LINES}行）`)
  return { severe: reasons.size > 0, reasons: [...reasons] }
}

/** ラベル名の配列から重度／軽度を読む。どちらも無い・両方ある場合は安全側で重度。 */
export function severityFromLabels(labels) {
  const names = labels.map((l) => (typeof l === 'string' ? l : l.name))
  return names.includes(LABEL_MINOR) && !names.includes(LABEL_SEVERE) ? LABEL_MINOR : LABEL_SEVERE
}

/**
 * 報告書（Markdown）を issue の単位に分ける。見出しは「## [重度] タイトル」か「## [軽度] タイトル」。
 * 重度／軽度が書かれていない見出しは重度として扱う。
 * @param {string} text
 * @returns {{severity: string, title: string, body: string}[]}
 */
export function parseReport(text) {
  const items = []
  let cur = null
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^##\s+(?:[[【［]\s*(重度|軽度)\s*[\]】］]\s*)?(.+?)\s*$/.exec(line)
    if (m && !line.startsWith('###')) {
      if (cur) items.push(cur)
      cur = { severity: m[1] ?? LABEL_SEVERE, title: m[2], lines: [] }
    } else if (cur) {
      cur.lines.push(line)
    }
  }
  if (cur) items.push(cur)
  return items.map(({ severity, title, lines }) => ({ severity, title, body: lines.join('\n').trim() }))
}
