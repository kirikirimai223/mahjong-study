---
name: naga-loss-update
description: NAGA Dec-2026 loss-based update: new report JSON fields, impact on jandemy
---
# NAGA 損失ベース悪手アップデート (announced 2026-12, page naga.dmv.nico/htmls/naga_loss_bad_update.html)
- naga.dmv.nico is blocked from the cloud container's network; read it via the user's built-in browser pane.
- New report JSON fields (additive; dahai_pred / dahai_detail / huro / reach stay RAW policy, so jandemy's import doesn't break):
  - per step, per type (null if none): dahai_adj, dahai_ge_top, dahai_bad_conf, dahai_loss = [通常, 立直][37 tiles], ints x scale.
  - own_eval[t] {hora, kyushu: v, ankan/kakan: {tile: v}}; eval_real[t] = v of the actual action; huro_eval {seat: [t]{0-5 huro,6 ron: v}}; huro_real {seat:[t] v}.
  - v = [補正推奨度, 第一候補以上確率, 悪手確信度, 予測損失] (x eval_info.scale, viewer divides by 10000).
  - top-level eval_info {scale, types{t:{bad_rule{loss_ge, conf_ge, adj_lt}, share, rank_pt, pt_mult(default 30 → 段位pt), pt_label}}}.
  - 損失悪手 = not first choice AND loss >= loss_ge AND conf >= conf_ge (policy/policy_loss kinds) or adj < adj_lt (loss11).
- Confirmed on a real report (2026-12-11, types ニシキ/アナンタ/ウロボロス): scale 10000; ニシキ scope 'dahai' (no eval on riichi discards), loss_ge 0.02 (=0.6段位pt), conf_ge 0.95; ウロボロス pt_mult 10, rank_pt 9/1/-3/-7. jandemy's older stored reports have no eval fields.
- Getting data into the container: naga.dmv.nico, tenhou.net and the prod vercel app are blocked; fetch in the browser pane, gzip+base64 there, copy out in ~7KB chunks and check per-chunk sha256.
- PR #20 (MERGED 2026-12-11 at user's ask, merge commit 595b16d): imports eval → dist/top/realP become 補正推奨度, NagaDecision/NagaCall.loss {pt,bad}, lossDist, NagaKyoku.lossUnit; 悪手 = 損失悪手 where available else 5%. Fixture test/naga-eval-report.json.gz, e2e/naga_loss.py.
- Follow-ups merged 2026-12-11: #21 (loss shown as "−0.1", hidden under 0.05) and #23 (river in rows of 6 so the sideways riichi tile no longer drops a tile; 損失悪手 shown as red 「悪手」 mark; 実際 hidden when the real tile is already a candidate; candidates nowrap; AI order via 並び替え ▲▼, saved in localStorage prefs.order). User checks on iPhone (390px): keep each AI row on one line.
