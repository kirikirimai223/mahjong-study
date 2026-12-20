// onnxruntime は、計算の部品1つごとに最大4GBの共有メモリを予約する。iPhone の Safari は予約した分を数えるので、
// 使う量が少なくても「Out of memory」で断られる（https://bugs.webkit.org/show_bug.cgi?id=255103）。予約の上限を下げる
const PAGE = 65536;

/** 共有メモリの上限を mb までに下げた WebAssembly.Memory を作る（小さいもの・共有でないものはそのまま） */
export function cappedMemory(Base: typeof WebAssembly.Memory, mb: number): typeof WebAssembly.Memory {
  const max = (mb * 1024 * 1024) / PAGE;
  return class extends Base {
    constructor(d: WebAssembly.MemoryDescriptor) {
      super(d.shared && d.maximum != null && d.maximum > max && d.initial <= max ? { ...d, maximum: max } : d);
    }
  };
}
