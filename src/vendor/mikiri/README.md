# Mikiri（ブラウザ用 SDK）

Miai の推論エンジン [Mikiri](https://github.com/nanomena/mikiri)（MIT License、© nanomena）の
`bindings/web/src` を、タグ `v2612`（commit `05481ce19ef2c0ad3bc366204fa2584005a33796`）からそのまま置いたもの。

変えたところ：

- `worker.ts`：WebAssembly のモジュールを読む `import()` に `/* @vite-ignore */` を付けた（Vite の警告を出さないため）
- `worker.ts`・`worker_protocol.ts`・`index.ts`：`configure`（重みを読み直さずに席・モデル・東風かどうかを変える）を足した

`public/mikiri/v2613/` の `mikiri.mjs`・`mikiri.wasm`・`mikiri.json` は、`main` の commit `c1d6fb4f`（`v2613` に PR #9 の高速化が入ったもの）に `scripts/mikiri/wasm-speed.patch` を当てて作ったもの
（`bindings/web/build_wasm.sh` を、新しい Emscripten で通るよう `emcc` を `em++` にして実行）。差分の中身は次の3つで、答えはほぼ変わらない（半荘1つで、推奨度の差は最大0.1ポイントほど）。

- 行列の計算（`gemm.cpp`）：ブラウザ用を、4行×12列ずつまとめて計算する形に書き直した。0 が半分より多い入力は、0 を飛ばす
- 内積（`runtime.cpp`）：4つずつまとめて計算する
- `feed_json`（`mjai_session.cpp`）：放銃率や和了率の計算は、答えに使う最後の場面だけにした

作り直したら、フォルダの名前（`v2613`）と `src/lib/miaiEngine.ts` の `wasmUrl` を変える。端末に残った古いファイルと混ざると動かない。
`public/mikiri/mikiri_v1.wgsl`（WebGPU 用）は元のまま置いてあるが、今は使っていない。

モデルの重み（`riichi-4p-2613.safetensors`）はリポジトリに入れない。Miai Model License 1.0 で、配るときは
このライセンスの写しを付け、「Miai Mahjong by nanomena」（https://riichi.miai.moe/）と表記する。
