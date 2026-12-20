// pxr の計算：牌譜からモデルの入力を作る部分（Rust → WebAssembly）と、モデル（ONNX 3つ）をつなぐ。画面にも Worker にも依らない
import type { InferenceSession, Tensor } from 'onnxruntime-web/wasm';
import type { PxrDecision, PxrOutput } from './pxr';
import type { MjaiEvent } from './mikiri';

type Arr = { data: Float32Array | Int32Array; dims: number[] };
/** fresh：局の始まり（持ち越す状態を作り直す）。nEvents：前の判断からの出来事の数 */
export type PxrStep = PxrDecision & { fresh: boolean; nEvents: number; inputs: Record<string, Arr> };

type Exports = { memory: WebAssembly.Memory; pxr_alloc(n: number): number; pxr_free(p: number, n: number): void; pxr_prepare(p: number, n: number): number };
type Head = { bytes: number; table: [string, string, number, number[]][]; error: string | null;
  decisions: (PxrDecision & { n_events: number; n_trans: number; fresh: number })[] };
const TYPES = { f4: Float32Array, i4: Int32Array, i2: Int16Array, i1: Int8Array, u1: Uint8Array } as const;

export async function loadFeatures(wasm: BufferSource): Promise<Exports> {
  return (await WebAssembly.instantiate(await WebAssembly.compile(wasm), {})).exports as unknown as Exports;
}

/** 1局の出来事（start_kyoku から。4人の手牌・ツモが全部分かっているもの）から、その席の判断ごとの入力を作る */
export function prepareRound(x: Exports, events: MjaiEvent[], seat: number): PxrStep[] {
  const text = new TextEncoder().encode(JSON.stringify({ events, seat }));
  const p = x.pxr_alloc(text.length);
  new Uint8Array(x.memory.buffer, p, text.length).set(text);
  let r: number;
  // 途中で止まった部品は中のメモリが壊れているかもしれないので、解放もせず、使う側で作り直す（pxr.worker.ts）
  try { r = x.pxr_prepare(p, text.length); } catch { throw new Error('牌譜を読めませんでした（計算の部品が止まりました）'); }
  x.pxr_free(p, text.length);
  const [ok, n] = new Uint32Array(x.memory.buffer.slice(r, r + 8));
  const buf = x.memory.buffer.slice(r + 8, r + 8 + n);
  x.pxr_free(r, n + 8);
  if (!ok) throw new Error(`牌譜を読めませんでした（${new TextDecoder().decode(buf)}）`);
  const size = new Uint32Array(buf.slice(0, 4))[0];
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, size))) as Head;
  if (head.error) throw new Error(`牌譜を最後まで読めませんでした（${head.error}）`);
  const base = Math.ceil((4 + size) / 4) * 4;
  return head.decisions.map(({ n_events, n_trans, fresh, ...d }, i) => {
    const inputs: Record<string, Arr> = {};
    for (const [name, type, offset, dims] of head.table) {
      const T = TYPES[type as keyof typeof TYPES];
      const at = base + i * head.bytes + offset;
      const raw = new T(buf.slice(at, at + dims.reduce((a, b) => a * b, 1) * T.BYTES_PER_ELEMENT));
      inputs[name] = { data: raw instanceof Float32Array ? raw : Int32Array.from(raw), dims };
    }
    // 使わない行は、判断の数（1）を入れておくと数えられない
    inputs.t_dec.data.fill(1, n_trans);
    return { ...d, fresh: fresh > 0, nEvents: n_events, inputs };
  });
}

export type PxrParts = { start: Uint8Array; event: Uint8Array; main: Uint8Array; init: Uint8Array };
/** まとめたファイル（長さ4バイト・目次の JSON・中身）を分ける */
export function unpackModel(b: ArrayBuffer): PxrParts {
  const n = new DataView(b).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n))) as Record<keyof PxrParts, [number, number]>;
  const part = (k: keyof PxrParts) => new Uint8Array(b.slice(4 + n + head[k][0], 4 + n + head[k][0] + head[k][1]));
  return { start: part('start'), event: part('event'), main: part('main'), init: part('init') };
}

type Ort = { InferenceSession: typeof InferenceSession; Tensor: typeof Tensor };
type State = { P: Tensor; R: Tensor; K: Tensor; V: Tensor };
const STATE = ['P', 'R', 'K', 'V'];

export class PxrModel {
  private state: State | null = null;
  private ort: Ort;
  private start: InferenceSession;
  private event: InferenceSession;
  private main: InferenceSession;
  private init: Float32Array;
  private constructor(ort: Ort, s: InferenceSession[], init: Float32Array) {
    this.ort = ort; [this.start, this.event, this.main] = s; this.init = init;
  }

  static async create(ort: Ort, parts: PxrParts) {
    const s: InferenceSession[] = [];
    for (const b of [parts.start, parts.event, parts.main]) s.push(await ort.InferenceSession.create(b, { executionProviders: ['wasm'] }));
    return new PxrModel(ort, s, new Float32Array(parts.init.buffer));
  }

  private tensor(a: Arr): Tensor {
    return a.data instanceof Float32Array ? new this.ort.Tensor('float32', a.data, a.dims) : new this.ort.Tensor('int32', a.data, a.dims);
  }

  /** 次の判断を評価する（局の始まりから順に呼ぶ） */
  async step(d: PxrStep): Promise<PxrOutput> {
    const f32 = (v: Float32Array, dims: number[]) => new this.ort.Tensor('float32', v, dims);
    if (d.fresh) {
      const half = this.init.length / 2;
      this.state = {
        P: (await this.start.run({ ctx: this.tensor(d.inputs.ctx) })).P,
        R: f32(new Float32Array(97 * 4 * 32), [1, 97, 4, 32]),
        K: f32(this.init.slice(0, half), [1, 4, 4, 98, 32]), V: f32(this.init.slice(half), [1, 4, 4, 98, 32]),
      };
    }
    if (!this.state) throw new Error('局の始まりから評価してください');
    const names = this.event.inputNames.filter((k) => !STATE.includes(k));
    const fixed = Object.fromEntries(names.filter((k) => !k.startsWith('e_')).map((k) => [k, this.tensor(d.inputs[k])]));
    for (let i = 0; i < d.nEvents; i++) {
      const feeds: Record<string, Tensor> = { ...this.state, ...fixed };
      for (const k of names) {
        if (!k.startsWith('e_')) continue;
        const { data, dims } = d.inputs[k];
        const n = data.length / dims[0];
        feeds[k] = this.tensor({ data: data.slice(i * n, (i + 1) * n), dims: [1, ...dims.slice(1)] });
      }
      const o = await this.event.run(feeds);
      this.state = { P: o.P1, R: o.R1, K: o.K1, V: o.V1 };
    }
    const feeds: Record<string, Tensor> = { P: this.state.P, R: this.state.R };
    for (const k of this.main.inputNames) if (!STATE.includes(k)) feeds[k] = this.tensor(d.inputs[k]);
    const o = await this.main.run(feeds);
    return { p: o.p.data as Float32Array, ten: o.ten.data as Float32Array, wait: o.wait.data as Float32Array };
  }
}
