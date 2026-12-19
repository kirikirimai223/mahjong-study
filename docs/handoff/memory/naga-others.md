---
name: naga-others
description: NAGA 他家の聴牌率・放銃の危険度 (tenpai_*/danger_*): data meaning, PR 40
---
# 他家の聴牌率・放銃の危険度 (PR 40, MERGED 2026-12-17 at user's ask, merge commit 7e15689)
- NAGA report steps carry tenpai_s/t/k [4] and danger_s/t/k [4][34], ints x10000. Index = viewer seat; s/t/k = viewer's 下家/対面/上家 (confirmed from NAGA viewer v2 game.js/hud.js and a riichi in test/naga-report.json.gz). NAGA labels them 聴牌率 and 放銃の危険度.
- danger is NOT an absolute deal-in rate: vs a riichi player it goes up to ~1.0 on many tiles; vs non-tenpai looking players it's ~0.001. Don't call it 放銃率 in the UI.
- naga.dmv.nico viewer JS is fetchable from the container: htmls/report_viewer_v2.html has <base href="report_viewer_v2/<build>/">, then js/*.js.
- PR 40: stored per decision as NagaDecision.others (actor's view). Reports imported before PR 40 need re-import to show it. Also: 「結果」 chip pinned at right of the round row (opens 対局のまとめ from any round), recommend-bar numbers white with dark outline.
