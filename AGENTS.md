# jandemy（mahjong-study）で作業するエージェントへ（Codex・Claude 共通）

決まりの正本はこのファイル。`CLAUDE.md` は、Claude Code にこのファイルを読ませるための入口。

麻雀勉強会の支援アプリ。React 19 + Vite + TypeScript、DB は Supabase、配信は Vercel（main が本番）。構成は `README.md`、改善点の自動化（issue → PR → 軽度は自動マージ）は `docs/automation.md`。

## これまでの経緯を知りたいとき

- 今の状態・答え待ち・未着手の案：`project-status.md`（先に読む）
- 機能ごとの経緯と作りのメモ：`docs/handoff/README.md` の索引から、触る機能のものだけ読む（例：NAGA風は `memory/naga-look.md`、Miai は `memory/miai-engine.md`・`memory/miai-look.md`、色や文字は `memory/design.md`）
- どれも書いた時点の写し。食い違うときは、今のコードとこのファイルを正とする

## 進め方

- 返事・PRの説明・コメントは日本語で、やさしい言葉で書く
- 作業用のブランチで直し、下書き（draft）のPRを出す。`main` は本番（Vercel）に出るので、勝手にマージしない

## issue を実装するとき

- 1つの issue だけを直す。ついでの改善や、頼まれていないリファクタはしない
- 直したら必ず次をすべて通す。落ちたら直してから終える
  - `npm run lint`
  - `npm test`（先に `cp .env.example .env.local` が要る。無いと一部のテストが読み込みで落ちる）
  - `npm run build`
- 振る舞いを変えたら `test/` に Vitest のテストを足す（画面だけの見た目の変更は不要）
- コミットメッセージは日本語で、何をどう変えたかを1行目に書く
- 画面の言葉づかいは今の画面に合わせる（やさしい日本語、です・ます）
- コミット・PRの前は `node .claude/skills/verify/check.mjs --full`（`/verify`）でまとめて確かめ、`/selfaudit`（使える環境のとき）で自己点検する
- `.claude/hooks/` の安全フックが `.env` の読み書き・テストを消すコミット・本番 DB の操作などを止める。止められたら回避せず、理由を伝える

## 「軽度」の issue で触らないもの

軽度の issue は CI が通ると人のレビュー無しで本番に出る。次に触れる必要があるなら、触らずに issue へ
「重度の変更が必要」と理由をコメントして終える（判定の正本は `scripts/automation/severity.mjs`）。

- `supabase/`（DB・権限）、`api/`（サーバー側）、`src/lib/auth.tsx`・`src/lib/supabase.ts`・`src/lib/data.ts`
- `src/core/`・`src/editor/`（牌譜の変換とエディタ。記録が壊れうる）
- `package.json`・`package-lock.json`（依存の追加・更新）、`vercel.json`・`vite.config.ts`・tsconfig・`.oxlintrc.json`
- `public/sw.js`・`public/manifest.webmanifest`、`.github/`、`scripts/automation/`、`CLAUDE.md`・`AGENTS.md`・`.claude/`・`.agents/`、`.env*`
- テストの削除、300行を超える変更

## してはいけないこと

- テストを消す・飛ばす・弱めて通す
- DB のマイグレーションを本番に適用する、鍵やトークンを書く・表示する・コミットする（`.env*` の中身は触らない。上の `.env.local` を作るのだけはよい）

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
