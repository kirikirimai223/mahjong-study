---
name: consider-note
description: 検討ノート (PR 33): 2打牌比較・簡易シミュ・もしも・Claude相談; design & limits
---
# 検討ノート (PR 33, MERGED 2026-12-19 by the user, merge commit 3e6f755)
- User's own commit before merge: merged main in and made the consult "copy the prompt" only (removed the in-app Claude button). Check the code before assuming api/consult.ts is wired in.
- User showed another app's review screen (打牌の比較, 迷った2候補, 局/半荘収支の簡易予測, 検討ノート with ChatGPT) and a note: type 「推奨はAだが○○の理由でBが有利」 → how much better/worse, swap tiles/scores, simulate per 局 and 半荘. Built an original jandemy version (not a copy of the look).
- Review page: <details> 「検討ノート」 under the AI panel for each discard frame (?note=1 opens it). src/components/ConsiderNote.tsx, src/lib/consider.ts (situationOf, dangerTo, simulate, consultPrompt), src/lib/shanten.ts.
- Sim is a heuristic Monte Carlo (shanten/ukeire greedy, riichi danger by 現物/筋/字牌, fixed rates for opponents); UI says it's a rough estimate. Calibrated roughly: ryanmen dama tenpai ~59% win, 1-shanten ~19% (turn 6, no riichi). Rest of 半荘 = no renchan, fixed distribution.
- Consult: api/consult.ts (claude-opus-5-5, needs ANTHROPIC_API_KEY, still unset) + free path copying the prompt for claude.ai. Save = study_comments row with tags ['検討ノート'].
- Possible follow-ups not built: better opponent/yaku model, 鳴き判断の比較, 局面一覧 search panel, saved what-if scenarios.
