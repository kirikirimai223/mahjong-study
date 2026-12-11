// 終局図の写真を縮めてサーバー（api/board-photo）に送り、読み取り結果を受け取る
import type { PhotoRead } from './photoBoard';

const LONG_EDGE = 2576; // 画像認識が細かく見られる大きさ（これより大きくても縮められる）
const MAX_B64 = 3_800_000; // 送れる大きさ（Vercel の本文の上限 4.5MB の内側）

/** 写真を長い辺 LONG_EDGE までの JPEG にする（向きは写真の情報どおり） */
export async function shrinkPhoto(file: Blob): Promise<{ data: string; mediaType: 'image/jpeg'; width: number; height: number }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, LONG_EDGE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale); const h = Math.round(bmp.height * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  for (const q of [0.9, 0.8, 0.7, 0.55]) {
    const data = canvas.toDataURL('image/jpeg', q).split(',')[1];
    if (data.length <= MAX_B64) return { data, mediaType: 'image/jpeg', width: w, height: h };
  }
  throw new Error('写真が大きすぎて送れません');
}

/** 写真を読み取る（30秒〜1分半ほどかかる） */
export async function readPhoto(file: Blob): Promise<PhotoRead> {
  const img = await shrinkPhoto(file);
  const { supabase } = await import('./supabase');
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('ログインし直してから使ってください');
  let res: Response;
  try {
    res = await fetch('/api/board-photo', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ image: img.data, mediaType: img.mediaType }),
    });
  } catch {
    throw new Error('サーバーに接続できませんでした');
  }
  const body = await res.json().catch(() => ({})) as PhotoRead & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `写真を読み取れませんでした（${res.status}）`);
  if (!body.seats?.bottom) throw new Error('読み取り結果の形が正しくありません');
  return body;
}
