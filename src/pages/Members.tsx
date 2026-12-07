import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { APP_NAME, APP_NAME_KANA } from '../brand';
import { useAuth, useMember } from '../lib/auth';
import { errorText, supabase, type Member } from '../lib/supabase';

type Invite = { email: string; invited_at: string };

export function Members() {
  const me = useMember();
  const { setMember } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [name, setName] = useState(me.display_name);
  const [email, setEmail] = useState('');
  const [msg, setMsg] = useState('');
  const [shown, setShown] = useState<string | null>(null);

  async function load() {
    const m = await supabase.from('study_members').select('id, display_name, is_admin').order('created_at');
    if (m.data) setMembers(m.data as Member[]);
    if (me.is_admin) {
      const i = await supabase.from('study_invites').select('email, invited_at').order('invited_at', { ascending: false });
      if (i.data) setInvites(i.data as Invite[]);
    }
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveName(e: FormEvent) {
    e.preventDefault();
    const v = name.trim();
    if (!v || v === me.display_name) return;
    const { data, error } = await supabase.from('study_members').update({ display_name: v }).eq('id', me.id).select('id, display_name, is_admin').single();
    if (error) return setMsg(errorText(error));
    setMember(data as Member); setMsg('表示名を変えました'); load();
  }
  async function invite(e: FormEvent) {
    e.preventDefault();
    const v = email.trim().toLowerCase();
    if (!v) return;
    const { error } = await supabase.from('study_invites').insert({ email: v, invited_by: me.id });
    if (error) return setMsg(/duplicate/.test(error.message) ? 'そのアドレスは招待済みです' : errorText(error));
    setEmail(''); setShown(v); setMsg(`${v} を招待しました。下の案内文を送ってください`); load();
  }
  async function uninvite(v: string) {
    const { error } = await supabase.from('study_invites').delete().eq('email', v);
    if (error) return setMsg(errorText(error));
    load();
  }

  return (
    <main className="members">
      <div className="members-head">
        <div><small className="quiet">勉強会の人たち</small><h2>メンバー</h2></div>
        <div className="avatars" aria-hidden="true">{members.slice(0, 5).map((m, i) => <span key={m.id} className="avatar" style={{ zIndex: 10 - i }}>{m.display_name.slice(0, 1)}</span>)}</div>
      </div>
      <div className="members-tabs">
        <span className="on">メンバー<b className="num">{members.length}</b></span>
        <Link to="/players">名寄せ・スタッツ</Link>
      </div>
      <form className="card row" onSubmit={saveName}>
        <label className="grow">あなたの表示名<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <button>変更</button>
      </form>
      <ul className="list">
        {members.map((m) => (
          <li key={m.id} className="card row between member-row">
            <span className="avatar" aria-hidden="true">{m.display_name.slice(0, 1)}</span>
            <span className="grow">{m.display_name}{m.id === me.id && <small className="quiet">（あなた）</small>}</span>
            {m.is_admin && <small className="tag">管理者</small>}
          </li>
        ))}
      </ul>
      {me.is_admin && (
        <>
          <h3>招待</h3>
          <form className="card row" onSubmit={invite}>
            <label className="grow">メールアドレス<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <button className="primary">招待</button>
          </form>
          <ul className="list">
            {invites.map((i) => (
              <li key={i.email} className="card invite-row">
                <div className="row between"><span className="avatar" aria-hidden="true">{i.email.slice(0, 1).toUpperCase()}</span><span className="grow mail">{i.email}<small className="quiet">{i.invited_at.slice(0, 10).replace(/-/g, '/')} に招待</small></span>
                  <span className="row"><button onClick={() => setShown(shown === i.email ? null : i.email)}>案内文</button><button className="danger" onClick={() => uninvite(i.email)}>取り消す</button></span></div>
                {shown === i.email && <InviteText email={i.email} onCopied={() => setMsg('案内文をコピーしました')} />}
              </li>
            ))}
          </ul>
          <p className="quiet small">メールは自動では届きません。案内文をLINEなどで送ってください。招待を取り消しても、すでに登録した人はメンバーのままです。</p>
        </>
      )}
      {msg && <p className="flash-inline">{msg}</p>}
    </main>
  );
}

/** 招待した人に送る案内文（登録画面へのリンクつき） */
function inviteMessage(email: string, origin = window.location.origin) {
  const url = `${origin}/?signup=1&email=${encodeURIComponent(email)}`;
  return `麻雀勉強会のアプリ「${APP_NAME}（${APP_NAME_KANA}）」に招待しました。\n下のリンクを開き、このメールアドレス（${email}）とパスワードを決めて「登録する」を押してください。\n${url}\nスマホではホーム画面に追加すると、アプリのように使えます。`;
}

function InviteText({ email, onCopied }: { email: string; onCopied: () => void }) {
  const text = inviteMessage(email);
  async function copy() {
    try { await navigator.clipboard.writeText(text); onCopied(); } catch { /* コピーできない環境では、表示した文を長押しで選んでもらう */ }
  }
  async function share() {
    try { await navigator.share({ text }); } catch { /* 閉じただけ */ }
  }
  return (
    <div>
      <p className="invite-text">{text}</p>
      <div className="row"><button className="primary" onClick={copy}>コピー</button>{'share' in navigator && <button onClick={share}>共有</button>}</div>
    </div>
  );
}
