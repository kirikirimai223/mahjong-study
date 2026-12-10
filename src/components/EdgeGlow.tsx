// 局を保存するときの光（Inspora の「SwiftUI edge glow」を参考に、テーマの色で）
// warm：保存中は画面の下から暖色の光がにじむ。done：保存できたら画面のふちがアクセント色に光って、すっと消える
export type GlowMode = 'off' | 'warm' | 'done';

export function EdgeGlow({ mode }: { mode: GlowMode }) {
  return <div className={`edge-glow ${mode}`} aria-hidden="true" />;
}
