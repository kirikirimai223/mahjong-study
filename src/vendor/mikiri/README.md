# Mikiri（ブラウザ用 SDK）

Miai の推論エンジン [Mikiri](https://github.com/nanomena/mikiri)（MIT License、© nanomena）の
`bindings/web/src` を、タグ `v2612`（commit `05481ce19ef2c0ad3bc366204fa2584005a33796`）からそのまま置いたもの。

変えたところ：

- `worker.ts`：WebAssembly のモジュールを読む `import()` に `/* @vite-ignore */` を付けた（Vite の警告を出さないため）
- `worker.ts`・`worker_protocol.ts`・`index.ts`：`configure`（重みを読み直さずに席・モデル・東風かどうかを変える）を足した

`public/mikiri/` の `mikiri.mjs`・`mikiri.wasm`・`mikiri.json`・`mikiri_v1.wgsl` は同じタグから作ったもの
（`bindings/web/build_wasm.sh` を、新しい Emscripten で通るよう `emcc` を `em++` にして実行。`mikiri.json` と WGSL はそのまま）。

モデルの重み（`riichi-4p-2612.safetensors`）はリポジトリに入れない。Miai Model License 1.0 で、配るときは
このライセンスの写しを付け、「Miai Mahjong by nanomena」（https://riichi.miai.moe/）と表記する。
