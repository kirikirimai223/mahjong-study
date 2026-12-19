---
name: photo-board
description: 終局図の写真→牌譜 feature (PR 15): design, limits, what's pending
---
# 終局図の写真から牌譜 (PR #15, merged 2026-12-11; user will do the API key steps later)
- First Claude API use in the app: api/board-photo.ts calls claude-opus-5-5 (vision, structured JSON output). Needs Vercel env ANTHROPIC_API_KEY (not set yet; user must create the key). Only study members can call it (checks Supabase rpc study_is_member with the user's token).
- Flow: round editor 「写真」 button → read → user fixes tiles, picks per meld 「鳴いたあと最初に切った牌」 (a tile in the caller's river, or 「◯◯に鳴かれた牌」), result → src/lib/photoBoard.ts solveCalls reinserts called tiles into rivers, then editor data + tenhou JSON.
- User wants it free: PR #16 adds 「Claude のアプリで読み取る（無料）」 — copy prompt (src/lib/photoPrompt.ts), read the photo in claude.ai, paste reply. API path stays optional (key not set). Real cost estimate for API path: ~10–40円/枚.
- User wants to skip the meld-timing step: PR #17 (merged 2026-12-11) adds 「このまま入れて、副露はエディタで入れる」 (editorAsIs) + a list of the melds not yet entered; editor's 「鳴かれて河から消えた牌を鳴いた」 now works for seats with a hand but no haipai. If there are 2+ calls, entering the earlier call first places tiles correctly. User then wanted read melds kept too: PR #18 (merged 2026-12-11) puts melds in provisionally (called tile at end of the source river, ron tile stays last); user fixes timing in editor via tap called tile → tap after-discard → 「このチーのまま確定」.
- PR #27 (2026-12-14, user bug report): entering 配牌 after a photo import showed mostly 「?」. Fix: seats with haipai + photo hand show the photo hand as current hand (draws = diff); diagnose names haipai tiles that don't fit; random-filled hands carry `handGuessed` and are ignored once haipai is entered. e2e/photo_haipai.py.
- PR #28 (merged): removing a meld on a photo seat returns its tiles to b.hand (commit() diffs meld tiles); 「?」 on photo seats fills b.hand from palette. PR #29 (merged): diagnose pool counts whole river/melds, not truncated steps. PR #30 (merged): a seat's own haipai tile can be put in its river.
- 2026-12-14 user asked why bugs keep coming (tile accounting scattered in editor; state mutated in ~40 places). User OK'd the fix 2026-12-15 → PR #31 (merged 2026-12-15): src/core/tiles.ts (currentHand, remainingAt(board,t,place) for every palette place, invariantErrors), src/editor/ops.js (data edits + beforeEdit/afterEdit used by commit; DEV console invariant check), test/editorOps.test.ts (randomized edits on photo-imported real logs). New palette places go through remainingAt, new edits through ops.js.
- PR #32 (merged 2026-12-15): photo seats get a 手牌-tab toggle 「開始時の手牌／終局の手牌（写真）」 (ui.handTarget) to delete/replace/add tiles in b.hand.
- PR #34 (2026-12-16, user bug report 「手牌を消したのに手前の手牌が消せない」): on photo seats 「この家の手牌をすべて消す」 only cleared haipai (by design) and vanished at 0 haipai. Now shown whenever a photo hand exists, with choice 「開始時の手牌だけ消す」/「写真の手牌・副露も含めてすべて消す」 (clearhaipai v=all). e2e/clear_photo_hand.py.
- Limits: draw order / tsumogiri / face-down hands random-filled; kan order within one turn and 槍槓 not supported.
- Real-photo reading untested until the key exists.
