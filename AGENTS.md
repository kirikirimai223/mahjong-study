# jandemy（mahjong-study）— Codex など Claude 以外のエージェント向けの案内

このリポジトリの決まりは `CLAUDE.md` にまとめてある。作業を始める前に `CLAUDE.md` を読み、そのとおりに進める。
構成は `README.md`、改善点の自動化（issue → PR → 軽度は自動マージ）は `docs/automation.md`。

これまでの経緯は、`project-status.md`（今の状態・答え待ち）を先に読み、足りなければ `docs/handoff/README.md` の索引から触る機能のメモを読む。

下は、とくに大事な決まりの写し。`CLAUDE.md` と食い違うときは `CLAUDE.md` を正とする。

## 必ず守ること
- 返事・PRの説明・コメント・コミットメッセージは日本語で書く。コミットの1行目に、何をどう変えたかを書く
- 作業用のブランチで直し、下書き（draft）のPRを出す。`main` は本番（Vercel）に出るので、勝手にマージしない
- 1つの issue だけを直す。ついでの改善や、頼まれていないリファクタはしない
- テストを消す・飛ばす・弱めて通すことはしない
- DB のマイグレーションを本番に適用しない（必要なときは人に確かめる）
- 鍵やトークンを書かない・表示しない・コミットしない。`.env*` は触らない
- 画面の言葉づかいは今の画面に合わせる（やさしい日本語、です・ます）

## 「軽度」の issue で触らないもの
軽度の issue は CI が通ると人のレビュー無しで本番に出る。次に触れる必要があるなら、触らずに issue へ
「重度の変更が必要」と理由をコメントして終える（判定の正本は `scripts/automation/severity.mjs`）。

- `supabase/`（DB・権限）、`api/`（サーバー側）、`src/lib/auth.tsx`・`src/lib/supabase.ts`・`src/lib/data.ts`
- `src/core/`・`src/editor/`（牌譜の変換とエディタ。記録が壊れうる）
- `package.json`・`package-lock.json`、`vercel.json`・`vite.config.ts`・tsconfig・`.oxlintrc.json`
- `public/sw.js`・`public/manifest.webmanifest`、`.github/`、`scripts/automation/`、`CLAUDE.md`・`AGENTS.md`、`.env*`
- テストの削除、300行を超える変更

## コマンド
直したら次をすべて通す。落ちたら直してから終える。
- `npm run lint`
- `npm test`（先に `cp .env.example .env.local` が要る。無いと一部のテストが読み込みで落ちる）
- `npm run build`

振る舞いを変えたら `test/` に Vitest のテストを足す（画面だけの見た目の変更は不要）。

## Review guidelines（PRを見るとき）
指摘は日本語で、重さ（直さないと困る／直したほうがよい／好み）を付けて短く書く。とくに次を見る。
- 軽度のPRが、上の「触らないもの」に触れていないか。300行を超えていないか
- 牌譜・記録が壊れないか：天鳳形式の変換、配牌・ツモの補完、局の進み、保存や削除
- NAGA・Miai・epsilon などの解析の取り込みで、別の対局の解析を混ぜていないか、数字の計算がずれていないか
- テストが消されたり弱められたりしていないか。振る舞いを変えたのにテストが足りていないか
- 鍵・トークン・メールアドレスがコード、ログ、画面、PRに出ていないか
- スマホの幅（390px・360px）で横にはみ出さないか
- 画面の文言がやさしい日本語の「です・ます」で短く、今の画面と合っているか
- AIっぽい飾りを足していないか（光るにじみの影、グラデーションの文字、絵文字や記号のアイコン、区切りごとのフェードイン）
