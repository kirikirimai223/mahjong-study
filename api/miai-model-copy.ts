// 【一時的・プレビュー専用】Miai のモデルの重み（Mikiri v2612 のリリース）を、この プロジェクトの Vercel Blob に写す。
// Blob の書き込みの鍵（BLOB_READ_WRITE_TOKEN）はサーバーにしか無いので、ここで GitHub から取ってきて上げる。
// 写し終えたら、この関数は消す。本番（VERCEL_ENV=production）では動かない
// GET /api/miai-model-copy
import { createHash } from 'node:crypto';

const SRC = 'https://github.com/nanomena/mikiri/releases/download/v2612/riichi-4p-2612.safetensors';
const SHA256 = '00c647edef44bccef45b5df36ee5f2181fc6070bd26253968461dcb3892bae04';
const PATHNAME = 'miai/riichi-4p-2612.safetensors';
const LICENSE_SRC = 'https://github.com/nanomena/mikiri/releases/download/v2612/MODEL-LICENSE.txt';

export const config = { maxDuration: 300 };

async function put(token: string, pathname: string, body: Uint8Array, type: string) {
  const storeId = token.split('_')[3] ?? '';
  const res = await fetch(`https://vercel.com/api/blob/?${new URLSearchParams({ pathname })}`, {
    method: 'PUT',
    body: body as BodyInit,
    headers: {
      authorization: `Bearer ${token}`,
      'x-api-version': '13',
      'x-vercel-blob-store-id': storeId,
      'x-vercel-blob-access': 'public',
      'x-add-random-suffix': '0',
      'x-allow-overwrite': '1',
      'x-content-type': type,
      'x-cache-control-max-age': '31536000',
      'x-content-length': String(body.byteLength),
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Blob に上げられませんでした（${res.status}）：${text.slice(0, 300)}`);
  return JSON.parse(text) as { url: string };
}

export async function GET(): Promise<Response> {
  if (process.env.VERCEL_ENV === 'production') return new Response('not found', { status: 404 });
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) return Response.json({ error: 'BLOB_READ_WRITE_TOKEN がありません' }, { status: 500 });
  try {
    const src = await fetch(SRC);
    if (!src.ok) throw new Error(`GitHub から読めませんでした（${src.status}）`);
    const bytes = new Uint8Array(await src.arrayBuffer());
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== SHA256) throw new Error(`中身が違います（sha256 ${sha}）`);
    const model = await put(token, PATHNAME, bytes, 'application/octet-stream');
    const lic = new Uint8Array(await (await fetch(LICENSE_SRC)).arrayBuffer());
    const license = await put(token, 'miai/MODEL-LICENSE.txt', lic, 'text/plain; charset=utf-8');
    return Response.json({ ok: true, bytes: bytes.byteLength, sha256: sha, model: model.url, license: license.url });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 500 });
  }
}
