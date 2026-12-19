# jandemy（mahjong-study）で作業するエージェントへ

麻雀勉強会の支援アプリ。React 19 + Vite + TypeScript、DB は Supabase、配信は Vercel（main が本番）。構成は README.md。

## これまでの経緯を知りたいとき

- 今の状態・答え待ち・未着手の案：`project-status.md`（先に読む）
- 機能ごとの経緯と作りのメモ：`docs/handoff/README.md` の索引から、触る機能のものだけ読む（例：NAGA風は `memory/naga-look.md`、Miai は `memory/miai-engine.md`・`memory/miai-look.md`、色や文字は `memory/design.md`）
- どれも書いた時点の写し。食い違うときは、今のコードとこのファイルを正とする

## issue を実装するとき

- 1つの issue だけを直す。ついでの改善や、頼まれていないリファクタはしない
- 直したら必ず次をすべて通す。落ちたら直してから終える
  - `npm run lint`
  - `npm test`
  - `npm run build`
- 振る舞いを変えたら `test/` に Vitest のテストを足す（画面だけの見た目の変更は不要）
- コミットメッセージは日本語で、何をどう変えたかを1行目に書く
- 画面の言葉づかいは今の画面に合わせる（やさしい日本語、です・ます）

## 「軽度」の issue で触らないもの

軽度の issue は CI が通ると人のレビュー無しで本番に出る。次に触れる必要があるなら、触らずに issue へ
「重度の変更が必要」と理由をコメントして終える（判定の正本は `scripts/automation/severity.mjs`）。

- `supabase/`（DB・権限）、`api/`（サーバー側）、`src/lib/auth.tsx`・`src/lib/supabase.ts`・`src/lib/data.ts`
- `src/core/`・`src/editor/`（牌譜の変換とエディタ。記録が壊れうる）
- `package.json`・`package-lock.json`（依存の追加・更新）、`vercel.json`・`vite.config.ts`・tsconfig
- `public/sw.js`・`public/manifest.webmanifest`、`.github/`、`scripts/automation/`、`CLAUDE.md`、`.env*`
- テストの削除、300行を超える変更

## してはいけないこと

- テストを消す・飛ばす・弱めて通す
- DB のマイグレーションを本番に適用する、シークレットを書く・表示する
