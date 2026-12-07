// Google ドライブのファイルを、Google の選択画面（Google Picker）で選んで読む。
// iPhone の「ファイル」にドライブが出ない人でも、ドライブにある epsilon の結果ファイルを選べるようにするため。
// 使うには Google Cloud で作った次の3つを、Vercel の環境変数に入れる（無ければボタンを出さない）：
//   VITE_GOOGLE_CLIENT_ID … OAuth クライアント ID（ウェブ アプリケーション。承認済みの JavaScript 生成元にアプリの URL）
//   VITE_GOOGLE_API_KEY   … API キー（Google Picker API を使えるもの）
//   VITE_GOOGLE_APP_ID    … プロジェクト番号（選んだファイルだけを読む権限 drive.file に要る）
// 権限は drive.file（選んだファイルだけ読める）。ファイルの共有の設定は変えなくてよい

const env = import.meta.env as Record<string, string | undefined>;
const CLIENT_ID = env.VITE_GOOGLE_CLIENT_ID;
const API_KEY = env.VITE_GOOGLE_API_KEY;
const APP_ID = env.VITE_GOOGLE_APP_ID;
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

/** Google ドライブから選べるように設定してあるか */
export const driveConfigured = () => !!(CLIENT_ID && API_KEY && APP_ID);

const scripts = new Map<string, Promise<void>>();
function loadScript(src: string): Promise<void> {
  let p = scripts.get(src);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { scripts.delete(src); reject(new Error('Google の部品を読み込めませんでした（通信を確かめてください）')); };
      document.head.appendChild(s);
    });
    scripts.set(src, p);
  }
  return p;
}

let ready: Promise<void> | null = null;
/** Google の部品（選択画面とログイン）を前もって読み込む。ボタンを押したときにすぐ開けるように（iPhone は押した直後でないと窓を開けない） */
export function preloadDrive(): Promise<void> {
  if (!driveConfigured()) return Promise.resolve();
  ready ??= Promise.all([
    loadScript('https://apis.google.com/js/api.js').then(() => new Promise<void>((res) => (window as any).gapi.load('picker', () => res()))),
    loadScript('https://accounts.google.com/gsi/client'),
  ]).then(() => undefined).catch((e) => { ready = null; throw e; });
  return ready;
}

let token: { value: string; until: number } | null = null;
let tokenClient: any = null;

/** Google にログインして、選んだファイルを読む許可（drive.file）をもらう。ボタンを押した処理の中で、待たずに呼ぶこと */
function getToken(): Promise<string> {
  if (token && token.until > Date.now() + 60_000) return Promise.resolve(token.value);
  const g = (window as any).google;
  if (!g?.accounts?.oauth2) return Promise.reject(new Error('Google の部品をまだ読み込んでいます。少し待ってからもう一度押してください'));
  return new Promise((resolve, reject) => {
    tokenClient ??= g.accounts.oauth2.initTokenClient({ client_id: CLIENT_ID, scope: SCOPE, callback: () => {} });
    tokenClient.callback = (r: { access_token?: string; expires_in?: number; error?: string }) => {
      if (!r.access_token) return reject(new Error(r.error === 'access_denied' ? 'Google ドライブを読む許可がもらえませんでした' : 'Google にログインできませんでした'));
      token = { value: r.access_token, until: Date.now() + (r.expires_in ?? 3600) * 1000 };
      resolve(r.access_token);
    };
    tokenClient.error_callback = (e: { type?: string }) => reject(new Error(e.type === 'popup_closed' ? 'ログインの画面が閉じられました' : 'Google のログインの画面を開けませんでした（ポップアップを許可してください）'));
    tokenClient.requestAccessToken({ prompt: token ? '' : undefined });
  });
}

/** 選択画面を開き、選んだファイルを返す。選ばずに閉じたら null */
function openPicker(accessToken: string): Promise<{ id: string; name: string } | null> {
  const g = (window as any).google;
  return new Promise((resolve) => {
    const view = new g.picker.DocsView(g.picker.ViewId.DOCS).setIncludeFolders(true).setMode(g.picker.DocsViewMode.LIST);
    const picker = new g.picker.PickerBuilder()
      .addView(view)
      .setOAuthToken(accessToken)
      .setDeveloperKey(API_KEY)
      .setAppId(APP_ID)
      .setLocale('ja')
      .setTitle('epsilonの結果のファイル（.epsilon-reviewer.json.gz）を選ぶ')
      .setCallback((d: { action: string; docs?: { id: string; name: string }[] }) => {
        if (d.action === g.picker.Action.PICKED && d.docs?.[0]) resolve({ id: d.docs[0].id, name: d.docs[0].name });
        else if (d.action === g.picker.Action.CANCEL) resolve(null);
      })
      .build();
    picker.setVisible(true);
  });
}

/** Google ドライブからファイルを選んで読む。選ばずに閉じたら null */
export async function pickFromDrive(): Promise<File | null> {
  if (!driveConfigured()) throw new Error('Google ドライブから選ぶ設定がまだありません');
  const accessToken = await getToken();
  await preloadDrive();
  const doc = await openPicker(accessToken);
  if (!doc) return null;
  const r = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(doc.id)}?alt=media`, { headers: { authorization: `Bearer ${accessToken}` } });
  if (r.status === 401) { token = null; throw new Error('Google のログインが切れました。もう一度押してください'); }
  if (!r.ok) throw new Error(`Google ドライブのファイルを読めませんでした（${r.status}）`);
  return new File([await r.blob()], doc.name);
}
