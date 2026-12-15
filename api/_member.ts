// api/ の関数で共通：勉強会のメンバーかを確かめる（ファイル名が _ で始まるので、これ自体は API にならない）
/** 勉強会のメンバーか（Supabase の study_is_member をその人の権限で呼ぶ）。メンバーなら true、違えば理由 */
export async function member(auth: string): Promise<true | string> {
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
