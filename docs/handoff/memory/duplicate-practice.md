---
name: duplicate-practice
description: 難易度別デュプリケート練習 (2026-12-17 design stage): difficulty metric, data findings
---
# 難易度別デュプリケート練習 (design stage; see also project-status.md, which says it is on hold / 見送り中 as of 2026-12-19, and PR 65)
- Design doc: Claude Doc https://claude.ai/artifact/QnskzAQeoKtF8Vyqrk41Hk (copy: docs/handoff/docs/duplicate-practice-design.md)
- Unit = 1局 × 1席. 迷う打牌 = NAGA 3 types' pred differ OR ニシキ top1 < 50%. ★ by share of 迷う打牌: <15/15-30/30-45/45-60/>=60%. Exclude kyoku-seats with <6 discards.
- Prod data 2026-12-17: 386 kyoku-seats → ★1 64, ★2 115, ★3 97, ★4 60, ★5 50. Difficulty vs player's bad rate corr 0.04.
- Validation: when NAGA types split, other AIs (study_ai_reviews engine mortal/other) match ニシキ only 24-36%; when they agree, 75-83%. So NAGA alone is enough.
- 2026-12-18 user asked first: show difficulty on the review screen, only for rounds analyzed by >=2 AIs (sites NAGA/極雀/Miai/epsilon by reportId prefix). PR 42 (src/lib/difficulty.ts): 勝負所 = all loaded types' 1番手 split; skip decisions all types >=98% agree; ★ thresholds 20/35/50/65% (calibrated on 90 multi-AI rounds); hide if <4 counted decisions. Shown under the h2. MERGED 2026-12-18 at user's ask (merge commit 0cfc06b).
- 2026-12-19 user asked: 半荘全体の難しさ in 対局のまとめ. PR 62: gameDifficulty() pools counts over multi-AI rounds (same thresholds), shows 4人まとめ line under the title + per-seat in card and 4人の比較 column; nothing if no multi-AI round. MERGED 2026-12-19 at user's ask (merge commit 7aa581a).
- Proposed v1: follow actual game path (reset to recorded hand each turn), answer whole kyoku without per-move feedback, score = NAGA一致数 + 予測損失合計, compare with others. Needs new answers table (heavy change, migration needs user's OK). Open: 鳴き判断, NAGA-vs-NAGA games (◯NAGA names) included, show others by name.
