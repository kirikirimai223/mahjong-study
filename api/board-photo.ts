// 終局図の写真から、河・手牌・副露・ドラ表示牌を読み取る（Claude の画像認識）
// POST /api/board-photo  { image: <base64>, mediaType: 'image/jpeg' | 'image/png' | 'image/webp' }
//   Authorization: Bearer <Supabase のアクセストークン>（勉強会のメンバーだけ使える。APIの料金がかかるため）
// → src/lib/photoBoard.ts の PhotoRead
// Vercel の環境変数 ANTHROPIC_API_KEY が要る
import Anthropic from '@anthropic-ai/sdk';

const MODEL = 'claude-opus-5-5';
const MAX_BYTES = 4 * 1024 * 1024; // base64 を戻した画像の上限（Vercel の本文の上限 4.5MB に収める）

const TILE = [
  ...['m', 'p', 's'].flatMap((s) => ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].map((n) => `${n}${s}`)),
  ...['1', '2', '3', '4', '5', '6', '7'].map((n) => `${n}z`),
];
const tile = { type: 'string', enum: TILE };
const seat = {
  type: 'object',
  additionalProperties: false,
  required: ['river', 'hand', 'handVisible', 'melds'],
  properties: {
    river: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['tile', 'sideways'], properties: { tile, sideways: { type: 'boolean' } } },
    },
    hand: { type: 'array', items: tile },
    handVisible: { type: 'boolean' },
    melds: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'tiles', 'sideways'],
        properties: {
          kind: { type: 'string', enum: ['chi', 'pon', 'kan_open', 'ankan'] },
          tiles: { type: 'array', items: tile },
          sideways: { type: 'integer' },
        },
      },
    },
  },
};
const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['seats', 'doraIndicators', 'uraIndicators', 'notes'],
  properties: {
    seats: {
      type: 'object',
      additionalProperties: false,
      required: ['bottom', 'right', 'top', 'left'],
      properties: { bottom: seat, right: seat, top: seat, left: seat },
    },
    doraIndicators: { type: 'array', items: tile },
    uraIndicators: { type: 'array', items: tile },
    notes: { type: 'string' },
  },
};

const PROMPT = `This is a photo, taken from above, of a 4-player Japanese riichi mahjong table at the end of a hand.
Read every visible tile and return it in the JSON format.

Tile codes: 1m-9m = characters (萬子), 1p-9p = circles (筒子), 1s-9s = bamboo (索子), 0m/0p/0s = red five (赤五: the five printed in red),
1z=East 東, 2z=South 南, 3z=West 西, 4z=North 北, 5z=White 白 (blank face), 6z=Green 發, 7z=Red 中.
Note: 1s is usually a bird. A plain 5 with the usual colours is 5m/5p/5s; only use 0m/0p/0s when the tile is clearly the special red five.

Seats: "bottom" is the player nearest the camera (bottom edge of the photo), "right" is the right edge, "top" the far edge, "left" the left edge.
Always describe each player's tiles from THAT player's own point of view (as they sit facing the centre of the table), not from the camera.

For each seat:
- river: the discards in that player's pond (in front of them, between their hand and the centre of the table), in discard order.
  The first row is the one nearest the centre; within a row, read left to right as seen by that player. Usually 6 tiles per row; the last row may be longer.
  sideways=true for a tile placed sideways (rotated 90°) in the pond, which marks a riichi declaration. A tile that is pushed out of line at the end of a pond is still part of it.
- hand: the tiles of the player's hand if they are face up (shown at the end), left to right as seen by that player. Include a winning tile placed next to the hand.
  handVisible=false and hand=[] if the hand is face down or not visible.
- melds: called sets (chi/pon/kan), usually placed at the player's right-hand side near the table edge (for the bottom player: bottom-right; right player: top-right; top player: top-left; left player: bottom-left).
  List melds in the order they were placed (the first one is closest to the table corner/edge), tiles left to right as seen by that player.
  sideways = index (0-based) of the tile turned sideways, -1 if none. kind: chi (3 tiles in sequence), pon (3 same), kan_open (4 same with one sideways, or a sideways tile with a second tile stacked on it: count it as 4 tiles),
  ankan (4 same with the two end tiles face down: still report all 4 tiles with their face value, which you can infer from the visible ones).
- Do not confuse the wall (rows of face-down tiles, often coloured backs) with hands or ponds.

doraIndicators: face-up tiles in the dead wall (the dora indicators), usually one tile flipped face up on top of the remaining wall. uraIndicators: only if ura-dora indicators were also revealed, else [].
notes: in Japanese, briefly list anything you are unsure about (e.g. "奥の家の河3段目の2枚目は5sか6sか不明"), or "" if nothing.`;

export async function POST(request: Request): Promise<Response> {
  if (!process.env.ANTHROPIC_API_KEY) return json({ error: '写真の読み取りがまだ使えません（サーバーに ANTHROPIC_API_KEY が設定されていません）' }, 503);
  const who = await member(request.headers.get('authorization') ?? '');
  if (who !== true) return json({ error: who }, 401);

  let body: { image?: unknown; mediaType?: unknown };
  try { body = await request.json(); } catch { return json({ error: '写真が送られていません' }, 400); }
  const image = typeof body.image === 'string' ? body.image : '';
  const mediaType = body.mediaType === 'image/png' || body.mediaType === 'image/webp' ? body.mediaType : 'image/jpeg';
  if (!image || !/^[A-Za-z0-9+/=]+$/.test(image)) return json({ error: '写真が送られていません' }, 400);
  if (image.length * 0.75 > MAX_BYTES) return json({ error: '写真が大きすぎます' }, 413);

  const client = new Anthropic();
  try {
    const stream = client.beta.messages.stream({
      model: MODEL,
      max_tokens: 32000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      thinking: { type: 'adaptive' },
      output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
          { type: 'text', text: PROMPT },
        ],
      }],
    });
    const msg = await stream.finalMessage();
    if (msg.stop_reason === 'refusal') return json({ error: '写真を読み取れませんでした（読み取りを断られました）' }, 422);
    if (msg.stop_reason === 'max_tokens') return json({ error: '写真を読み取りきれませんでした。もう一度試してください' }, 502);
    const text = msg.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('');
    let read: unknown;
    try { read = JSON.parse(text); } catch { return json({ error: '読み取り結果の形が正しくありません。もう一度試してください' }, 502); }
    return json(read, 200);
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return json({ error: 'サーバーの ANTHROPIC_API_KEY が正しくありません' }, 503);
    if (e instanceof Anthropic.RateLimitError) return json({ error: '読み取りが混み合っています。少し待ってからもう一度試してください' }, 429);
    if (e instanceof Anthropic.BadRequestError) return json({ error: `写真を送れませんでした（${e.message.slice(0, 200)}）` }, 400);
    if (e instanceof Anthropic.APIError) return json({ error: `読み取りでエラーが起きました（${e.status ?? '接続'}）` }, 502);
    return json({ error: '読み取りでエラーが起きました' }, 502);
  }
}

/** 勉強会のメンバーか（Supabase の study_is_member をその人の権限で呼ぶ）。メンバーなら true、違えば理由 */
async function member(auth: string): Promise<true | string> {
  const url = process.env.VITE_SUPABASE_URL ?? process.env.SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return 'サーバーの設定が足りません（Supabase のURL）';
  if (!/^Bearer \S+$/.test(auth)) return 'ログインしてから使ってください';
  try {
    const r = await fetch(`${url}/rest/v1/rpc/study_is_member`, {
      method: 'POST', headers: { apikey: key, authorization: auth, 'content-type': 'application/json' }, body: '{}',
    });
    if (!r.ok) return 'ログインし直してから使ってください';
    return (await r.json()) === true ? true : '勉強会のメンバーだけが使えます';
  } catch {
    return 'ログインの確認ができませんでした';
  }
}

function json(v: unknown, status: number): Response {
  return new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}
