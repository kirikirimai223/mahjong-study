# 画面チェック → issue → PR → 自動マージ の流れ

```
毎週月曜、クラウドの Claude（プロジェクトの定期実行）が:
  1. 偽のデータでアプリを動かし、全画面を 390px と 360px で撮る（e2e/crawl.py。本物のデータには触れない）
  2. 撮った画面と自動の検査結果を見て、改善点を「重度／軽度」付きで issue にする
  3. 直して lint・テスト・ビルドを通し、PR を出す（軽度はまとめて1本、重度は1件1本）
  4. プロジェクトのスレッドに結果を報告する
↓
CI（.github/workflows/ci.yml: lint・テスト・ビルド）
↓
軽度 → CI が通ったら自動でマージ → Vercel が本番に出す
重度 → いいださんがレビューしてマージ
```

いいださんの PC での作業や、鍵・リポジトリ設定の登録はいりません。

## 定期実行の台本（クラウドの Claude が毎回この通りに動く）

1. main を最新にし、`npm ci`、`cp .env.example .env.local`、`pip install playwright`
2. `npx vite --port 5173` を起動し、`python3 e2e/crawl.py /tmp/crawl` を実行
   （Chromium の場所が違う環境では、`playwright._impl.browser_type.BrowserType.launch` に `executable_path` を渡して動かす）
3. `/tmp/crawl/report.json` と全部の PNG を見る。見ること:
   - 画面のエラー、コンソールのエラー、横はみ出し（`scrollWidth > clientWidth`）、はみ出した要素、壊れた画像、表示の遅さ
   - 字の切れ・重なり、読みにくい色（コントラスト）、押しにくい小さなボタン、分かりにくい文言、360px での崩れ
4. 見つけたものを、下の「重度／軽度の決め方」で分けて issue にする（ラベル: 改善報告 と 重度 か 軽度）。
   開いている issue と同じ問題は出さない。1回に出すのは多くて10件
5. 直す
   - 軽度: まとめて1本の PR（`Closes #番号` を並べる、ラベル「軽度」、変更は300行まで）
   - 重度: 1件1本の PR（ラベル「重度」）。1回に3本まで。残りは issue のまま
   - いいださんが「実装して」ラベルを付けた issue があれば、それも直す
   - `AGENTS.md` の決まりを守り、`npm run lint`・`npm test`・`npm run build` を通してから出す。
     PR には直す前と後の画面を添える
6. スレッドに「見た画面の数、issue、PR（軽度は自動マージ待ち、重度はレビュー待ち）」を短く報告する

## 重度／軽度の決め方

- 重度: データが消える・保存されない・間違って記録される、ログインや権限、牌譜の入力や変換の誤り、
  画面が開けない・固まる、サーバーとの通信の失敗
- 軽度: 見た目のずれ、文言、分かりにくい案内、ボタンの大きさや位置など、データに関わらないもの
- 迷ったら重度

## 自動マージの安全装置

ルールの正本は `scripts/automation/severity.mjs`（テスト: `test/automationSeverity.test.ts`）。

- 自動マージされるのは、「軽度」ラベルの PR で、作ったのが Claude か持ち主、下書きでなく、
  CI が成功したコミットが PR の最新のもの（CI の後に足されたコミットは入らない）
- 「軽度」でも、次のどれかに当たると、CI が通ったあとに自動で「重度」に切り替わり、レビュー待ちになる
  - DB（`supabase/`）、サーバー側（`api/`）、ログイン・権限・保存（`src/lib/auth.tsx`・`supabase.ts`・`data.ts`）
  - 牌譜の中核とエディタ（`src/core/`・`src/editor/`）
  - 依存パッケージ（`package.json`・`package-lock.json`）、ビルド・配信の設定、`public/sw.js`・マニフェスト
  - 自動化そのもの（`.github/`・`scripts/automation/`・`CLAUDE.md`・`AGENTS.md`・`.claude/`・`.agents/`）、`.env*`
  - テストの削除・移動、300行を超える変更
- 見張り（`.github/workflows/auto-merge.yml`）は main 側のスクリプトで判定するので、PR が見張りを書き換えても効かない
- 自動マージを止めたい PR は、「軽度」を外して「重度」を付ける

## 自分で見つけた改善点を足すとき

- GitHub で issue を作り（テンプレート「改善点（軽度）／（重度）」）、「実装して」ラベルを付ける → 次の定期実行で直る
- 報告書の形（`## [軽度] タイトル` の見出しが並ぶ Markdown）でまとめて登録することもできる:
  `npm run report:issues -- --clipboard`（Windows・Mac。`--dry-run` で確認だけ、ファイル名を渡せばファイルから）。
  使うには GitHub CLI（`gh auth login`）が要る
