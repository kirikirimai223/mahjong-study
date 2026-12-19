---
name: haif-gap
description: HAIF (haif.jp) vs jandemy feature gap research 2026-12-19, recommended order
---
# HAIF との差分調査 (2026-12-19)
- User wants to find features haif.jp has that jandemy lacks, then implement them.
- haif.jp is blocked by the cloud proxy; read it via the built-in browser on the user's device.
- Report: Claude Doc https://claude.ai/artifact/5YePBMVMJB4njS1tsQJeVw (copy: docs/handoff/docs/haif-gap-report.md)
- Gaps found: 状況別の悪手率レポート (他家リーチ後/終盤/副露/オーラス) + 代表的悪手 + 次に意識すること; 雀風診断4軸; 納得/要復習リスト; 悪手の理由の文章 (受け入れ枚数など); 7タイプで見た悪手の分類; コンボ数・損益分岐点; 押し引きドリル; 和了見込み当て; 1局タイムリープ; Mリーグ・ラウンジ (low fit).
- 2026-12-19 user approved #1: PR 50 (merged 2026-12-19) = 弱点レポート (8場面の悪手率, 課題=MIN_N 10以上で全体より高い最大, 代表悪手3, 意識すること) + 雀風4軸 vs ほかのメンバー平均 (self excluded). src/lib/weakness.ts, src/pages/PlayerWeakness.tsx; roundFacts got onDiscard ctx arg. No DB. 雀風「聴牌したら」needs NAGA riichi data.
- Landing page / bottom menu like HAIF: handled in a separate thread (PR 51).
- Recommended order: #1 状況別レポート+雀風 (Players page, no DB) → 要復習 (DB, 重度) → 押し引きドリル. Build in jandemy's own look, don't copy HAIF.
