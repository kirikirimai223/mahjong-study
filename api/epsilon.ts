// Epsilon AI レビュアーの共有リンクの解析結果を中継する。ブラウザから直接は読めないため（epsilonのサーバーが他のサイトからの読み込みを断る）
// GET /api/epsilon?url=<共有リンク>（http(s)://<サーバー>/?share=<resultId>）→ <サーバー>/api/shares/<resultId> の文書を返す
// GET /api/epsilon?drive=<ファイルの id> → Google ドライブに置いた結果ファイル（「リンクを知っている全員」に共有したもの）を返す
// epsilonは各自が動かすツールなので、サーバーはどこでもありうる。ただし自分のPC・家のネットワークの中のアドレスは、
// ここ（Vercel）からは届かないうえ、届いてはいけないので断る
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { gunzipSync, gzipSync } from 'node:zlib';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX = 64 * 1024 * 1024; // 展開した文書の上限（epsilonは gzip で 16MiB まで）
const LOCAL = 'このリンクは自分のPCや家のネットワークの中のアドレスなので、ここからは読めません。epsilonの結果をファイルに保存し、「epsilonの結果のファイル」から選んで取り込んでください';

export async function GET(request: Request): Promise<Response> {
  const drive = new URL(request.url).searchParams.get('drive');
  if (drive != null) return fromDrive(drive);
  const raw = new URL(request.url).searchParams.get('url') ?? '';
  let u: URL;
  try { u = new URL(raw); } catch { return json({ error: 'epsilonの共有リンク（…/?share=…）を貼ってください' }, 400); }
  const id = (u.searchParams.get('share') ?? '').toLowerCase();
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !UUID.test(id) || (u.pathname !== '/' && u.pathname !== '') || u.username || u.password) {
    return json({ error: 'epsilonの共有リンク（…/?share=…）の形ではありません' }, 400);
  }
  const where = await hostKind(u.hostname);
  if (where === 'unknown') return json({ error: `epsilonのサーバー（${u.hostname}）が見つかりません。リンクを確かめてください` }, 400);
  if (where === 'private') return json({ error: LOCAL }, 400);
  try {
    const r = await fetch(`${u.origin}/api/shares/${id}`, {
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 (mahjong-study)' },
      redirect: 'manual', signal: AbortSignal.timeout(20000),
    });
    if (r.status === 404) return json({ error: '解析結果が見つかりません（リンクが違うか、消されています）' }, 404);
    if (r.status >= 300 && r.status < 400) return json({ error: 'epsilonのサーバーが別の場所へ移るよう返しました。共有リンクを開き直して、そのURLを貼ってください' }, 502);
    if (!r.ok) return json({ error: `epsilonのサーバーがエラーを返しました（${r.status}）` }, 502);
    return docResponse(new Uint8Array(await r.arrayBuffer()), 'epsilonの解析結果ではないものが返りました');
  } catch {
    return json({ error: 'epsilonのサーバーに接続できませんでした（PCが止まっているか、インターネットから見えない場所にあります）' }, 502);
  }
}

const DRIVE_ID = /^[\w-]{20,100}$/;
const NOT_SHARED = 'Googleドライブのファイルを読めませんでした。ファイルの共有を「リンクを知っている全員」にしてから、もう一度貼ってください';
/** Google ドライブのファイルを読む。読めるのは「リンクを知っている全員」に共有したファイルだけ（ログインが要るものは断られる） */
async function fromDrive(id: string): Promise<Response> {
  if (!DRIVE_ID.test(id)) return json({ error: 'Googleドライブのファイルのリンクの形ではありません' }, 400);
  try {
    let url = `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
    let r: Response | null = null;
    // 転送はドライブの中だけ追う（ログインの画面へ転送されたら、共有されていない）
    for (let i = 0; i < 4; i++) {
      r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (mahjong-study)' }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
      if (r.status < 300 || r.status >= 400) break;
      const next = new URL(r.headers.get('location') ?? '', url);
      if (next.protocol !== 'https:' || !/(^|\.)(drive\.google\.com|drive\.usercontent\.google\.com|googleusercontent\.com)$/.test(next.hostname)) return json({ error: NOT_SHARED }, 403);
      url = next.toString();
    }
    if (!r || r.status === 401 || r.status === 403) return json({ error: NOT_SHARED }, 403);
    if (r.status === 404) return json({ error: 'Googleドライブにファイルが見つかりません（リンクが違うか、消されています）' }, 404);
    if (!r.ok) return json({ error: `Googleドライブがエラーを返しました（${r.status}）` }, 502);
    let body = new Uint8Array(await r.arrayBuffer());
    if (body.length > MAX) return json({ error: 'ファイルが大きすぎて読めません' }, 502);
    // 結果のファイルは gzip のまま置かれている
    if (body[0] === 0x1f && body[1] === 0x8b) {
      try { body = new Uint8Array(gunzipSync(body, { maxOutputLength: MAX })); } catch { return json({ error: 'ファイルを展開できませんでした' }, 502); }
    } else if ((r.headers.get('content-type') ?? '').includes('text/html')) return json({ error: NOT_SHARED }, 403);
    return docResponse(body, 'このファイルはepsilonの結果のファイルではありません（.epsilon-reviewer.json.gz を置いてください）');
  } catch {
    return json({ error: 'Googleドライブに接続できませんでした' }, 502);
  }
}

/** 文書を確かめて、gzip で返す（文書は大きいため） */
function docResponse(body: Uint8Array, notDoc: string): Response {
  if (body.length > MAX) return json({ error: '解析結果が大きすぎて読めません' }, 502);
  let doc: { format?: unknown; rounds?: unknown };
  try { doc = JSON.parse(new TextDecoder().decode(body)); } catch { return json({ error: notDoc }, 502); }
  if (!doc || !Array.isArray(doc.rounds)) return json({ error: notDoc }, 502);
  return new Response(gzipSync(body), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'content-encoding': 'gzip', 'cache-control': 'public, max-age=600, s-maxage=3600' },
  });
}

/** インターネットから見えるホストか（名前を引き、どのアドレスも自分・家・社内のネットワークでないこと） */
async function hostKind(host: string): Promise<'public' | 'private' | 'unknown'> {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || h.endsWith('.home.arpa')) return 'private';
  let addrs: string[];
  if (isIP(h)) addrs = [h];
  else {
    try { addrs = (await lookup(h, { all: true })).map((a) => a.address); } catch { return 'unknown'; }
  }
  if (!addrs.length) return 'unknown';
  return addrs.every((a) => !isPrivate(a)) ? 'public' : 'private';
}

export function isPrivate(a: string): boolean {
  if (isIP(a) === 4) {
    const [x, y] = a.split('.').map(Number);
    return x === 0 || x === 10 || x === 127 || (x === 100 && y >= 64 && y < 128) || (x === 169 && y === 254) || (x === 172 && y >= 16 && y < 32)
      || (x === 192 && y === 168) || (x === 192 && y === 0) || (x === 198 && (y === 18 || y === 19)) || x >= 224;
  }
  const v = a.toLowerCase();
  const m = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (m) return isPrivate(m[1]);
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe8') || v.startsWith('fe9') || v.startsWith('fea') || v.startsWith('feb') || v.startsWith('ff');
}

function json(v: unknown, status: number): Response {
  return new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}
