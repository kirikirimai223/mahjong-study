---
name: ui-kit
description: UI component library decision (Base UI headless), what uses it, PR 25
---
# UI kit decision (2026-12-12)
- User asked about Nuxt UI etc. Repo is React, so Nuxt UI (Vue) is out. Decided (user OK'd): no styled kit (shadcn/Mantine/HeroUI would clash with the custom design and need Tailwind); use **Base UI** (`@base-ui/react`, headless) only for behaviour, styled with existing CSS vars/classes.
- PR 25 (MERGED 2026-12-13, merge commit 1fea8fa, user asked): Toast (ToastHost + useFlash in src/components/ui.tsx), homework sheet = Drawer (src/components/AddHomeworkSheet.tsx, lazy), 「ファイルを選ぶ」 = Menu (src/components/FilePickMenu.tsx, lazy; popup is portaled so e2e selectors use `.pick-menu` not `details.import .pick-menu`). Delete confirmations stay two-tap (useConfirm).
- Bundle: Base UI adds ~66KB gzip if loaded eagerly; lazy-loading keeps first load +~11KB (toast). Main chunk is one ~1.3MB file (no route splitting yet).
- Base UI setup: `body { position:relative }` and `#root { isolation:isolate }` in app.css (iOS 26+ backdrop, portal stacking).
