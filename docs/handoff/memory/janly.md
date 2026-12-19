---
name: janly
description: The user's other app janly (sister app): repo access, stack, design state
---
# janly
- Repo kirikirimai223/janly (private) is reachable via add_repo (not saved to this project). Read its CLAUDE.md first: Next.js 15 + Supabase + Capacitor iOS; almost everything in app/g/[slug]/page.tsx (~6500 lines); colours via `C` in lib/colors.ts with 6 themes (light/dark/black/brown/green/くすみ); font Zen Kaku Gothic New; rules: show design options before implementing, draft PR, squash-merge only when told.
- janly already has: sliding Seg tabs, push/bottom sheets, save toast, shake, GroupTrend line chart, member search box. No dedicated number font, no unified search, no big-screen mode, no Motion library.
- 2026-12-08: thread "janly に活かせるデザインを洗い出す" offered candidates from jandemy (stats hero card + count-up, number font, unified search, TV/today scoreboard, latest-day card with sparkline).
- 2026-12-08 user: janly work = renew existing pages / make them a bit richer, not add pages. Liked Motion on stats pages, some Strava style, latest-day card + sparkline. janly has no login and everyone sees the same group page, so personal views need care (pick "me" per device, group-first default, don't shame losers). Design guide doc: https://claude.ai/artifact/8TxNtkBych18VyhUABop4t (copy: docs/handoff/docs/janly-design-guide.md). User handed it off to janly work themselves (thread closed 2026-12-08); no mocks pending here.
