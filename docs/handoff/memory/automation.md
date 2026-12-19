---
name: automation
description: 毎週の画面チェック→issue→PR→軽度自動マージ (PR 35, scheduled task): design, status
---
# 画面チェック → issue → PR → 自動マージ (PR #35, 2026-12-16)
- User wanted the "Skydive → report → pbpaste → issue → SWE-2.1 → PR → 軽度 auto-merge" flow. User's PC is Windows. User then asked to copy janly's approach (Claude Doc https://claude.ai/artifact/SgSYJWS4Sb4gs7j9ydpzJE): a project scheduled task where cloud Claude does everything; no PC steps, no secrets. Earlier GitHub-Actions-Claude design (CLAUDE_CODE_OAUTH_TOKEN) was dropped.
- Scheduled task trig_017fiHu8RZMMheo24xc5ZMoB 「jandemy 毎週の画面チェック」: Mondays 9:41 JST, fresh thread each run, push notification. Follows docs/automation.md 「定期実行の台本」; skips if PR 35 not merged.
- e2e/crawl.py: mock Supabase + seeded session/round/NAGA review, 13 routes × 390/360px → PNGs + report.json (errors, overflow, broken images, ms). Realtime websocket errors filtered.
- Auto-merge: no repo settings needed. auto-merge.yml: pull_request_target → pr-guard MODE=label (軽度→重度 if guarded files); workflow_run of CI success → MODE=merge squash-merges with sha=head_sha if 軽度, not draft, author claude[bot]/owner, sha is PR head. PRs made by Claude sessions are authored as kirikirimai223.
- Rules source: scripts/automation/severity.mjs (supabase/, api/, auth/supabase/data.ts, src/core/, src/editor/, deps, build config, sw.js, .github/, scripts/automation/, CLAUDE.md, .env*, test deletion, >300 lines).
- Labels: 重度, 軽度, 実装して (= next weekly run implements), 改善報告. Manual reports: `npm run report:issues -- --clipboard` (Windows OK).
- PR 35 merged 2026-12-16 (user asked). First run fired manually 2026-12-16 07:36Z. The task can't be fired with extra text (fresh-thread routine).
- Run notes (2026-12-16 run): crawl needs a wrapper patching playwright.async_api._generated.BrowserType.launch with executable_path=/opt/pw-browsers/chromium (patching _impl doesn't work with current pip playwright). Screens are full-page, so the sticky header shows mid-page on review shots (artifact, not a bug). Crawl rewrites /tmp/crawl, so copy before-shots out before re-running. PR must be non-draft for auto-merge; review request to owner fails (author = owner). Shots saved under project files shots/weekly-<date>/. Result: issues #36 #37, 軽度 PR #38 (issues closed 2026-12-19).
