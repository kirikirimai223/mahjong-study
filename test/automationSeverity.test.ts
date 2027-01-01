import { describe, expect, it } from 'vitest'
// @ts-expect-error 素の JS（GitHub Actions から node で直接動かすため）
import { classifyFiles, parseReport, severityFromLabels } from '../scripts/automation/severity.mjs'

describe('classifyFiles（自動マージしてよいか）', () => {
  it('画面とスタイルだけの小さな変更は軽度のまま', () => {
    const r = classifyFiles([
      { filename: 'src/pages/Home.tsx', status: 'modified', additions: 10, deletions: 2 },
      { filename: 'src/app.css', status: 'modified', additions: 5, deletions: 5 },
      { filename: 'test/home.test.ts', status: 'added', additions: 30, deletions: 0 },
    ])
    expect(r).toEqual({ severe: false, reasons: [] })
  })

  it.each([
    'supabase/migrations/20270101000000_x.sql',
    'api/naga-report.ts',
    'src/lib/auth.tsx',
    'src/lib/supabase.ts',
    'src/lib/data.ts',
    'src/core/reconstruct.ts',
    'src/editor/ops.js',
    'public/sw.js',
    'package.json',
    'package-lock.json',
    'vercel.json',
    '.github/workflows/ci.yml',
    'scripts/automation/severity.mjs',
    'CLAUDE.md',
    '.env.example',
    '.claude/settings.json',
    '.claude/hooks/guard-core.mjs',
    '.agents/hooks.json',
  ])('%s に触れたら重度', (filename) => {
    const r = classifyFiles([{ filename, status: 'modified', additions: 1, deletions: 1 }])
    expect(r.severe).toBe(true)
    expect(r.reasons[0]).toContain(filename)
  })

  it('守るファイルからの名前変更も重度', () => {
    const r = classifyFiles([{ filename: 'src/pages/x.ts', previous_filename: 'api/x.ts', status: 'renamed' }])
    expect(r.severe).toBe(true)
  })

  it('テストを消したら重度', () => {
    const r = classifyFiles([{ filename: 'test/quiz.test.ts', status: 'removed', additions: 0, deletions: 40 }])
    expect(r.severe).toBe(true)
    expect(r.reasons.join()).toContain('テストの削除')
  })

  it('大きすぎる変更は重度', () => {
    const r = classifyFiles([{ filename: 'src/pages/Home.tsx', status: 'modified', additions: 250, deletions: 51 }])
    expect(r.severe).toBe(true)
  })
})

describe('severityFromLabels', () => {
  it('軽度だけなら軽度、それ以外は安全側で重度', () => {
    expect(severityFromLabels(['軽度'])).toBe('軽度')
    expect(severityFromLabels([{ name: '軽度' }, { name: 'bug' }])).toBe('軽度')
    expect(severityFromLabels([])).toBe('重度')
    expect(severityFromLabels(['軽度', '重度'])).toBe('重度')
  })
})

describe('parseReport（報告書を issue に分ける）', () => {
  it('見出しごとに分け、重度／軽度を読む', () => {
    const items = parseReport(`# 改善点報告書

前置きは捨てる

## [軽度] ホームのボタンの文字が小さい
- 画面: ホーム
- 問題: 読みにくい

### 詳細
本文の小見出しはそのまま

## 【重度】保存したコメントが消える
- 再現: 1. 局を開く

## 見出しに重度が無い
本文
`)
    expect(items).toEqual([
      { severity: '軽度', title: 'ホームのボタンの文字が小さい', body: '- 画面: ホーム\n- 問題: 読みにくい\n\n### 詳細\n本文の小見出しはそのまま' },
      { severity: '重度', title: '保存したコメントが消える', body: '- 再現: 1. 局を開く' },
      { severity: '重度', title: '見出しに重度が無い', body: '本文' },
    ])
  })
})
