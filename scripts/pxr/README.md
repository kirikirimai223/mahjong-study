# pxr をブラウザで動かす部品の作り方

元は [pxr-mahjong](https://github.com/ShintaroMinami/pxr-mahjong) v1.0.0（コードは MIT、重みは CC BY-NC 4.0）。
jandemy は非営利で、作者名を画面に出して使う。有料にするときは、重みを外すか作者の許可が要る。

できるものは2つ。

- `src/vendor/pxr/pxrweb.wasm`：牌譜からモデルの入力を作る部品（Rust → WebAssembly。リポジトリに入れる）
- `pxr-7m-v1.1-fp16.bin`：モデル（約24MB。リポジトリに入れない。`public/pxr/models/` か `VITE_PXR_MODEL_URL` に置く）

## WebAssembly

`Cargo.toml` の隣に次の2つを置いてビルドする（Rust 1.88 以上）。

- `../wasmsrc`：pxr-mahjong の `native/pxr_rs`（`getrandom = "0.4"` を wasm32 向けの依存に足す）
- `../yamaweb`：yamawake-mahjong-arena v0.21.1。`src/rust/external.rs` に次を足す

```rust
pub fn replay_all(events: &[Value]) -> Value {
    crate::playout::replay_kyoku(events, &crate::playout::ReplayFilter::default())
}
```

```sh
RUSTFLAGS="--cfg getrandom_backend=\"custom\" --remap-path-prefix=<作業フォルダ>=pxr" cargo build --release --target wasm32-unknown-unknown
```

`--remap-path-prefix` は、手元のパス（ユーザー名など）をできたファイルに残さないため。公開の前に、残っていないか確かめる。

## モデル

pxr-mahjong の入った Python 3.12 に `onnx`・`onnxscript` を入れ、`weights/v11.pt`（pxr_7M_v1.1.pt）と `work/`・`web/` のあるフォルダで順に動かす。

1. `export.py`：ONNX 3つ（局の始まり・出来事1つ・判断）にする
2. `fp16.py`：大きい重みを半分の精度で持つ
3. `work/init.npz` の K・V を続けて `web/init.bin`（float32）に書き、`pack.py <出力先>` で1つにまとめる

作り直したら `src/lib/pxrEngine.ts` の `sha256`・`bytes` を直す。

## 確かめたこと（2026-12-20）

本物の半荘1つ・4人分の567判断で、元の PyTorch と比べた。推奨度の差は、そのままで最大 0.0000014、半分の精度で最大 0.00095。
