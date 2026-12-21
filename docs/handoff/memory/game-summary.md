---
name: game-summary
description: 半荘の結果発表「対局のまとめ」(PR 26): how NAGA metrics are computed, entry points
---
# 対局のまとめ (PR 26, MERGED 2026-12-14 at user's ask, merge commit 4378684; prod auto-deploys)
- Also works for Miai/極雀/epsilon (no loss data → card/table show 悪手率 = realP<5% instead of loss columns; since 2026-12-21 Miai uses the site's rule: p<1% over all judged decisions).
- Overlay on the review page (?sum=1). Opens from 最後の局の「次局」(becomes 「結果」), 終局図の「対局のまとめを見る」, header link 「対局のまとめ」.
- Formulas copied from NAGA viewer source (naga.dmv.nico/htmls/report_viewer_v2/<build>/js/analysis.js — reachable from the container now): 一致率/類似度 = discards only, skip post-riichi; 類似度 = 100 − mean |eval(real) − eval(pred)| over discards (adjusted 推奨度 for eval types); 類似度(素)/打牌推奨度悪手率 use raw policy; 損失悪手率/平均悪手確信度/予測損失 over all eval'd decisions incl. calls.
- Import now stores NagaLoss.conf and NagaDecision.rawP; reports imported before PR 26 show ― for 平均悪手確信度・類似度(素)・打牌推奨度悪手率 until re-imported.
- ウマオカ込 = 天鳳 25000/30000, uma 20-10 (4p only); app has no uma setting.
- 指摘を復習する = jump to first 悪手 (else first AIと違う) of that seat/AI, sets 自分 and 基準.
