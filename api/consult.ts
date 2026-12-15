// 検討ノートの「Claude に相談」：局面・2つの打牌・AIの評価・試算・本人の考えをまとめた文（src/lib/consider.ts の consultPrompt）を送り、答えを返す
// POST /api/consult  { prompt: string }  Authorization: Bearer <Supabase のアクセストークン>（勉強会のメンバーだけ。APIの料金がかかるため）
// Vercel の環境変数 ANTHROPIC_API_KEY が要る（写真の読み取りと同じキー）
import Anthropic from '@anthropic-ai/sdk';
import { member } from './_member';

const MODEL = 'claude-opus-5-5';
const MAX_CHARS = 12000;

export async function POST(request: Request): Promise<Response> {
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: 'アプリ内の相談はまだ使えません（サーバーに ANTHROPIC_API_KEY が設定されていません）。「Claude のアプリで相談」を使ってください' }, 503);
  const who = await member(request.headers.get('authorization') ?? '');
  if (who !== true) return json({ error: who }, 401);
  let body: { prompt?: unknown };
  try { body = await request.json(); } catch { return json({ error: '相談の内容が送られていません' }, 400); }
  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) return json({ error: '相談の内容が送られていません' }, 400);
  if (prompt.length > MAX_CHARS) return json({ error: '相談の内容が長すぎます' }, 413);

  const client = new Anthropic();
  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'medium' },
      messages: [{ role: 'user', content: prompt }],
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') return json({ error: '答えを得られませんでした' }, 422);
    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('').trim();
    if (!text) return json({ error: '答えが空でした。もう一度試してください' }, 502);
    return json({ text }, 200);
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'サーバーの ANTHROPIC_API_KEY が正しくありません' }, 503);
    if (e instanceof Anthropic.RateLimitError) return json({ error: '混み合っています。少し待ってからもう一度試してください' }, 429);
    if (e instanceof Anthropic.APIError) return json({ error: `相談でエラーが起きました（${e.status ?? '接続'}）` }, 502);
    return json({ error: '相談でエラーが起きました' }, 502);
  }
}

function json(v: unknown, status: number): Response {
  return new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}
