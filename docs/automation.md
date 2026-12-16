# 改善点 → issue → PR → 自動マージ の流れ

```
Skydive（ChatGPT / Codex の Mac 操作）で本番の全画面を見て、改善点報告書を書かせる
  ↓ 報告書をクリップボードにコピー
pbpaste | npm run report:issues        … 見出しごとに issue を作る（重度／軽度・「実装して」ラベルつき）
  ↓ 「実装して」ラベル
Claude Code（GitHub Actions, .github/workflows/claude.yml）が実装・テストして PR を作る
  ↓
CI（.github/workflows/ci.yml: lint・テスト・ビルド）
  ↓
軽度 → CI が通れば自動マージ → Vercel が本番に出す
重度 → いいださんがレビューしてマージ
```

## 1. Skydive に渡す指示（コピーして使う）

```
https://mahjong-study-theta.vercel.app を開き、ログインした状態で、メニューからたどれる画面を
すべて見て回ってください（勉強会・半荘・局の入力・振り返り・プレイヤー・宿題・何切る など）。
iPhone の幅（390px 前後）でも見てください。データの削除やメンバー招待など、取り消せない操作はしないでください。

見つけた改善点を、次の形の Markdown だけで書き、最後にクリップボードへコピーしてください。
1件ごとに「## [重度] タイトル」か「## [軽度] タイトル」の見出しを付けます。タイトルは何が困るかが分かる1行に。

## [軽度] タイトル
- 画面: 画面の名前と URL
- 問題: 何が困るか
- 再現: 1. … 2. …
- 期待: どうなってほしいか

重度／軽度の決め方:
- 重度: データが消える・保存されない・間違って記録される、ログインや権限、牌譜の入力や変換の誤り、
  画面が開けない・固まる、サーバーとの通信の失敗
- 軽度: 見た目のずれ、文言、分かりにくい案内、ボタンの大きさや位置など、データに関わらないもの
- 迷ったら重度
```

## 2. Mac で issue にする

```sh
cd mahjong-study
pbpaste | npm run report:issues -- --dry-run   # まず何ができるか見る（登録しない）
pbpaste | npm run report:issues                # 登録する。Claude がすぐ実装を始める
pbpaste | npm run report:issues -- --no-implement  # 登録だけ。実装させたい issue に後で「実装して」を付ける
```

同じタイトルの issue がまだ開いていれば、二重には作りません。

## 3. 重度／軽度の決め方（自動マージの安全装置）

ルールの正本は `scripts/automation/severity.mjs`（テスト: `test/automationSeverity.test.ts`）。

- 自動マージされるのは、「軽度」ラベルの PR で、作ったのが Claude（claude[bot]）か持ち主、下書きでないもの。
  実際のマージは、必須チェック「check」（CI）が通ったときに GitHub が行う
- 「軽度」でも、次のどれかに当たると自動で「重度」に切り替わり、レビュー待ちになる
  - DB（`supabase/`）、サーバー側（`api/`）、ログイン・権限・保存（`src/lib/auth.tsx`・`supabase.ts`・`data.ts`）
  - 牌譜の中核とエディタ（`src/core/`・`src/editor/`）
  - 依存パッケージ（`package.json`・`package-lock.json`）、ビルド・配信の設定、`public/sw.js`・マニフェスト
  - 自動化そのもの（`.github/`・`scripts/automation/`・`CLAUDE.md`）、`.env*`
  - テストの削除・移動、300行を超える変更
- 見張り（`.github/workflows/auto-merge.yml`）は main 側のスクリプトで判定するので、PR が見張りを書き換えても効かない
- main に必須チェック「check」が設定されていないと、軽度でも自動マージを有効にしない（テストを待たずにマージされるのを防ぐ）

## 4. PR の続きを頼む

PR や issue のコメントに `@claude` を付けて書くと、Claude が同じブランチで直す。
例: `@claude CI が落ちているので直して` / `@claude ボタンの色は今のままにして`

## 5. はじめに一度だけする設定

1. **この自動化の PR をマージする**（ワークフローは main に入ってから動く）
2. **Claude のトークンを登録**: Mac のターミナルで `claude setup-token` を実行（Claude の Pro / Max プランが必要）。
   出てきたトークンを GitHub の Settings → Secrets and variables → Actions → New repository secret に、
   名前 `CLAUDE_CODE_OAUTH_TOKEN` で登録
3. **Claude の GitHub アプリ**が mahjong-study に入っていることを確認: https://github.com/apps/claude
4. **main を守るルールを作る**: Settings → Rules → Rulesets → New ruleset → New branch ruleset
   - Ruleset name: `main`、Enforcement status: Active
   - Target branches: Add target → Include default branch
   - Bypass list に Repository admin を入れる（持ち主が直接 push できるように）
   - 「Require a pull request before merging」にチェック（Required approvals は 0 のまま）
   - 「Require status checks to pass」にチェック → Add checks で `check` を選ぶ
     （CI が一度でも動いていると候補に出る。この PR で動いている）
5. **自動マージを許可**: Settings → General → Pull Requests →「Allow auto-merge」にチェック。
   あわせて「Automatically delete head branches」もチェックしておくとブランチが溜まらない
6. **Mac に GitHub CLI**: `brew install gh` → `gh auth login`（issue 登録に使う）

## 注意

- 複数の issue に同時に「実装して」を付けると、Claude が並行して動く。Pro / Max の利用上限に当たったら、
  時間をおいてラベルを外して付け直す
- 軽度の PR は人が見ないまま本番に出る。気になる PR は「軽度」ラベルを外して「重度」を付ければ自動マージが止まる
- Supabase のマイグレーションは自動化の対象外（重度になり、本番への適用は今まで通り人が判断する）
