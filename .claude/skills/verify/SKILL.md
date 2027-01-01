---
name: verify
description: jandemy の変更をコミット・PRの前に確かめる手順（重度の判定・秘密の混入・lint・テスト・ビルド）。コミットやPRを出す前、「確認して」と言われたときに使う。本番の DB には触れない。
---

# jandemy の確認の手順

1. `git fetch origin` のあと、リポジトリの一番上で動かす：
   `node .claude/skills/verify/check.mjs --full`
   - `--full` を外すとビルドを飛ばす
   - PRが別のブランチの上に乗っているときは、くらべる元を最後に付ける（例 `origin/元のブランチ名`）
2. 結果の読み方（`NG` が1つでもあると終了コード 1）
   - `NG`：直してから、もう一度動かす。テストを消す・弱めて通さない
   - `要確認`：重度の変更など。頼まれた変更かを確かめ、PRの説明に書く。「軽度」の issue なら、`AGENTS.md` のとおり直すのをやめて相談する
   - `スキップ`：確かめていないこと。PRの説明に書く
3. `npm test` は `.env.local` が要る。無ければ `cp .env.example .env.local`（中身は表示しない・コミットしない）
4. PRの説明に、最後の「結果」の行と、確かめていないことを書く

判定のルールは `scripts/automation/severity.mjs` をそのまま使う（ここに写さない）。
画面の見た目（390px・360px）と本番の DB・解析の取り込みは、この確認ではわからない。
安全フックを変えたときは `node .claude/hooks/test-guard.mjs` も通す。
