# claude.ai からの引き継ぎ（docs/handoff）

claude.ai のプロジェクト「jandemy」にしかなかったものを、T3 Code など claude.ai を読めないエージェントでも読めるよう、2026-12-19 にリポジトリへ書き出しました。

- 今の状態と、いいださんの答え待ち・未着手の一覧は、リポジトリの一番上の `project-status.md` を先に読んでください
- 決まりの正本は `AGENTS.md`（`CLAUDE.md` はその入口）。ここにある記憶と食い違うときは、リポジトリのコードと `AGENTS.md` を正としてください
- 秘密のキー・トークン・パスワード・メールアドレスは書いていません（環境変数は名前だけ）

## 中身

| 場所 | 中身 |
|---|---|
| `threads.md` | 38 スレッドの経緯（何を頼まれ、どう進み、どう終わったか）。PR 番号つき |
| `memory/` | プロジェクトの記憶 20 件の写し（英語まじりの作業メモ）。下の索引を参照 |
| `docs/` | Claude Docs 3 件の Markdown の写し |
| `brand/` | ロゴの元の SVG（`jandemy-icon.svg`・`jandemy-mark.svg`） |
| `project-files.md` | claude.ai のファイル置き場（画面写真など）の一覧 |

## 記憶の索引（memory/）

記憶は機能ごとのメモで、書いた時点の事実です。古くなっていることがあるので、コードと GitHub で確かめてから使ってください。
写すときに、Google Cloud のプロジェクト番号や Blob のストア ID などの細かい識別子は外しました。

- `repo-overview.md` — リポジトリの構成、テストの動かし方、本番と DB、epsilon の取り込み
- `design.md` — 色・フォント・名前とロゴが決まった経緯、モック
- `design-rollout.md` — 新デザインの PR #6〜#14、DB の変更、動きの部品
- `janly.md` — 姉妹アプリ janly のこと
- `naga-loss-update.md` — NAGA の損失悪手アップデートと JSON の項目
- `photo-board.md` — 写真から局を作る（PR #15〜#18、#27〜#32、#34）
- `ios-pwa.md` — iPhone のホーム画面アプリのぼかしの帯
- `ui-kit.md` — Base UI を選んだ理由（PR #25）
- `game-summary.md` — 対局のまとめの計算式（PR #26）
- `consider-note.md` — 検討ノート（PR #33）
- `automation.md` — 毎週の画面チェックと自動マージ（PR #35）
- `ai-look.md` — AI っぽい見た目の見直しと、今後入れないもの（PR #39）
- `naga-others.md` — NAGA の他家の聴牌率・放銃の危険度（PR #40）
- `analysis-fit.md` — 別の対局の解析を取り込まない照合（PR #41）
- `duplicate-practice.md` — 難易度別デュプリケート練習、局と半荘の難しさ（PR #42・#62）
- `miai-look.md` — Miai風の振り返り、Miai の JSON（PR #43〜#48）
- `naga-look.md` — NAGA風の振り返り（PR #49、#54〜#61）
- `haif-gap.md` — HAIF との差分の調査（PR #50）
- `nav-landing.md` — ホームと下のメニュー（PR #51）
- `miai-engine.md` — jandemy の中で Miai を動かす（PR #52・#53）

## Claude Docs とアーティファクト

| 名前 | リンク | リポジトリの写し |
|---|---|---|
| HAIF にあって jandemy にない機能（調査） | https://claude.ai/artifact/5YePBMVMJB4njS1tsQJeVw | `docs/haif-gap-report.md` |
| 難易度別デュプリケート練習 設計案 | https://claude.ai/artifact/QnskzAQeoKtF8Vyqrk41Hk | `docs/duplicate-practice-design.md`（埋め込みの図1つは写せていません） |
| janly リニューアルのデザインガイド（jandemy から） | https://claude.ai/artifact/8TxNtkBych18VyhUABop4t | `docs/janly-design-guide.md` |
| 麻雀勉強会 janly デザイン モック（キャンバス） | https://claude.ai/artifact/CfZFkFUnYWQnz9b6ft9MBx | なし（絵のキャンバスなので、リンクだけ。中身の説明は `memory/design.md`） |
| 麻雀勉強会アプリ 名前とロゴ案（キャンバス） | https://claude.ai/artifact/8povMm4WFLczy8HnCTAXVp | なし（経緯は `memory/design.md`） |

このプロジェクトの外にあって、スレッドで参照したもの（写していません）：

- janly の自動化の流れ（janly プロジェクトの Claude Doc）：https://claude.ai/artifact/SgSYJWS4Sb4gs7j9ydpzJE
- janly のデザインルールまとめ：https://claude.ai/artifact/J17zqBMVErn2uqQmcrTuVo
- 要件定義書「麻雀勉強会支援ツール 要件定義書」（Claude Docs、Phase 1）：このプロジェクトの文書の一覧になく、見つけられませんでした（未確認）

## 定期で動いているもの

- 「jandemy 毎週の画面チェック」：毎週月曜 9:41（日本時間）、claude.ai のプロジェクトの定期タスクとして、クラウドの Claude が新しいスレッドで動く。手順は `docs/automation.md` の「定期実行の台本」
- これは claude.ai 側で動くので、T3 Code に移しても止まりません。止めたいときは claude.ai のプロジェクトの定期タスクから止めます

## 写していないもの

- いいださんがチャットに貼った画像 58 件（メンバーの名前などが写っていることがあるため）
- 画面写真 `shots/`（約 10MB。一覧は `project-files.md`）
- スレッドの会話の全文（要点は `threads.md` に、決まりは `memory/` にまとめた）
