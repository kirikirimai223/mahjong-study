---
name: analysis-fit
description: 別の対局の解析を取り込まない照合 (PR 41): rule, threshold, where it runs
---
# 解析と牌譜の照合 (PR 41, opened 2026-12-17)
- src/lib/analysisFit.ts: compares each decision's real discard (seat + discardIndex) with the round's stored tenhou_json river via replayFrames. >=90% same = same game. No tenhou_json → can't check (null) → attach as before.
- Used in Reviews.tsx (per-round URL: checked BEFORE inserting the row; mismatch = not added) and attachSummaryToRounds in naga.ts (half-game import: misfit rounds skipped, returned as `misfit`). saveImported (paifu+analysis from same source) unchanged.
- Fixtures: same round = 100% match; shifted/different game ≈ 0–2 of 6–17.
