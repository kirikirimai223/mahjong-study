---
name: nav-landing
description: HAIF風のホームと下メニュー (PR 51): routes, tabs, where nav is hidden
---
# ホームと下メニュー (PR 51, MERGED 2026-12-19 after PR 50 弱点レポート)
- User asked to imitate haif.jp's landing + bottom menu (jandemy's own look, no HAIF branding/text).
- Bottom tab bar (src/components/TabBar.tsx, src/lib/tabs.ts): ホーム / 勉強会 / 宿題 / 何切る / 成績(/players). Hidden on /rounds/* and /live/*.
- Top bar: logo + icon links さがす・メンバー・設定.
- Routes: / = Home (HomeHero bubble with big action buttons from src/lib/homeGuide.ts, then HomeStats, then StartSteps 3ステップ); session list moved to /sessions.
- e2e: mock_supabase.open_app now lands on /sessions.
- Screenshots: project files shots/haif-landing/.
