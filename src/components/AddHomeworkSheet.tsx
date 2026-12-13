// 宿題を足すシート（Base UI Drawer：下へスワイプで閉じる、背景スクロール止め、iOS キーボード対応）
import { useState, type FormEvent } from 'react';
import { Drawer } from '@base-ui/react/drawer';
import { addHomework, type HomeworkData } from '../lib/homework';
import { errorText } from '../lib/supabase';
import { fmtDate } from '../pages/Sessions';

const TAGS = ['押し引き', '手組み', '鳴き判断', '立直判断', '守備', '読むもの', 'その他'];

export default function AddSheet({ open, onOpenChange, ...rest }: { open: boolean; onOpenChange: (open: boolean) => void; sessions: HomeworkData['sessions']; defaultSession: string; onSaved: () => void }) {
  return (
    <Drawer.Root open={open} onOpenChange={(o) => onOpenChange(o)} swipeDirection="down">
      <Drawer.VirtualKeyboardProvider>
        <Drawer.Portal>
          <Drawer.Backdrop className="sheet-dim" />
          <Drawer.Viewport className="sheet-vp">
            <Drawer.Popup className="sheet card">
              <div className="sheet-grip" aria-hidden="true" />
              <Drawer.Content>
                <AddForm {...rest} onClose={() => onOpenChange(false)} />
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.VirtualKeyboardProvider>
    </Drawer.Root>
  );
}

function AddForm({ sessions, defaultSession, onClose, onSaved }: { sessions: HomeworkData['sessions']; defaultSession: string; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState('');
  const [tag, setTag] = useState('');
  const [due, setDue] = useState('');
  const [sid, setSid] = useState(defaultSession);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try { await addHomework({ title: title.trim(), tag, due_on: due || null, session_id: sid || null, round_id: null, position_key: null }); onSaved(); }
    catch (e2) { setErr(errorText(e2)); setBusy(false); }
  }
  return (
    <form className="stack" onSubmit={submit}>
      <Drawer.Title render={<b />}>宿題を足す</Drawer.Title>
      <label>やること<input autoFocus required value={title} placeholder="例：東2局の押し引きを自分で考えてくる" onChange={(e) => setTitle(e.target.value)} /></label>
      <div className="chips">{TAGS.map((t) => <button type="button" key={t} className={`chip ${tag === t ? 'on' : ''}`} onClick={() => setTag(tag === t ? '' : t)}>{t}</button>)}</div>
      <div className="grid4">
        <label>勉強会<select value={sid} onChange={(e) => setSid(e.target.value)}><option value="">決めない</option>{sessions.map((s) => <option key={s.id} value={s.id}>{fmtDate(s.held_on)} {s.title}</option>)}</select></label>
        <label>期限<input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
      </div>
      <div className="row between"><button type="button" onClick={onClose}>やめる</button><button className="primary" disabled={busy || !title.trim()}>{busy ? '保存中…' : '足す'}</button></div>
      {err && <p className="bad small">{err}</p>}
    </form>
  );
}
