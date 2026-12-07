// 宿題リスト（Things 3 風）：次の勉強会までにやること。済みは人ごと
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { EASE } from '../components/motion';
import { useMember } from '../lib/auth';
import { addHomework, deleteHomework, dueText, loadHomework, setDone, targetSession, type Homework as Hw, type HomeworkData } from '../lib/homework';
import { errorText } from '../lib/supabase';
import { useConfirm } from '../lib/useConfirm';
import { fmtDate } from './Sessions';

const CONFETTI = Array.from({ length: 12 }, (_, i) => ({ a: (i / 12) * Math.PI * 2, d: 40 + (i % 3) * 18 }));

export function Homework() {
  const me = useMember();
  const [data, setData] = useState<HomeworkData | null>(null);
  const [err, setErr] = useState('');
  const [adding, setAdding] = useState(false);
  const { confirm, isArmed } = useConfirm();
  const reload = () => loadHomework(me.id).then(setData, (e) => setErr(errorText(e)));
  useEffect(() => { reload(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const target = data ? targetSession(data.sessions) : undefined;
  const sections = useMemo(() => {
    if (!data) return [];
    const by = new Map<string, Hw[]>();
    for (const h of data.items) { const k = h.session_id ?? ''; by.set(k, [...(by.get(k) ?? []), h]); }
    const order = [target?.id ?? '', ...data.sessions.map((s) => s.id).filter((id) => id !== target?.id), ''];
    return [...new Set(order)].filter((k) => by.has(k)).map((k) => {
      const s = data.sessions.find((x) => x.id === k);
      return { key: k, title: s ? `${fmtDate(s.held_on)} ${s.title}`.trim() : '勉強会を決めていない宿題', items: by.get(k)! };
    });
  }, [data, target]);
  const mine = data?.items.filter((h) => (h.session_id ?? '') === (target?.id ?? '')) ?? [];
  const n = mine.filter((h) => data?.done.has(h.id)).length;
  const total = mine.length;
  const allDone = total > 0 && n === total;

  async function toggle(h: Hw) {
    if (!data) return;
    const on = !data.done.has(h.id);
    const done = new Set(data.done); if (on) done.add(h.id); else done.delete(h.id);
    setData({ ...data, done }); // 先に見た目を変える
    try { await setDone(h.id, on, me.id); } catch (e) { setErr(errorText(e)); reload(); }
  }
  async function remove(h: Hw) {
    if (!confirm(h.id)) return;
    try { await deleteHomework(h.id); reload(); } catch (e) { setErr(errorText(e)); }
  }

  const C = 40.8;
  return (
    <main className="homework">
      <div className="hw-head">
        <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
          <circle cx="15" cy="15" r="13" className="hw-pie-ring" />
          <motion.circle cx="15" cy="15" r="6.5" className="hw-pie" transform="rotate(-90 15 15)" strokeDasharray={C}
            animate={{ strokeDashoffset: C - (total ? (C * n) / total : 0) }} transition={{ type: 'spring', stiffness: 160, damping: 16 }} />
        </svg>
        <h2>{target && target.held_on >= new Date().toISOString().slice(0, 10) ? '次の勉強会まで' : '宿題'}</h2>
      </div>
      {target && (
        <p className="hw-sub">
          {fmtDate(target.held_on)}{target.title ? `　テーマ「${target.title}」` : ''}。
          {total > 0 ? <><span className="num accent">{n}/{total}</span> 終わりました。</> : 'まだ宿題はありません。'}
        </p>
      )}
      <AnimatePresence>
        {allDone && (
          <motion.div className="hw-all" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            ぜんぶ終わりました。当日を楽しみに！
            {CONFETTI.map((c, i) => (
              <motion.i key={i} aria-hidden="true" style={{ background: ['var(--accent)', 'var(--sub)', 'var(--neg)'][i % 3] }}
                initial={{ x: 0, y: 0, opacity: 1, rotate: 0 }} animate={{ x: Math.cos(c.a) * c.d * 2.2, y: Math.sin(c.a) * c.d, opacity: 0, rotate: 200 }} transition={{ duration: 0.9, delay: i * 0.02, ease: EASE }} />
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      {err && <p className="bad">{err}</p>}
      {!data && !err && <p className="quiet">読み込み中…</p>}
      {data && data.items.length === 0 && <p className="quiet">宿題はまだありません。右下の「＋」から足せます。振り返りの局面からも足せます。</p>}
      {sections.map((sec) => (
        <section key={sec.key} className="hw-sec">
          <h3>{sec.title}</h3>
          <ul>
            {sec.items.map((h, i) => {
              const done = data!.done.has(h.id);
              const due = dueText(h.due_on);
              const others = (data!.doneBy.get(h.id) ?? 0) - (done ? 1 : 0);
              return (
                <motion.li key={h.id} className={`hw-item ${done ? 'done' : ''}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: i * 0.04, ease: EASE }}>
                  <button className={`hw-check ${done ? 'on' : ''}`} aria-label={`${h.title}を${done ? '未完了に戻す' : '終わったことにする'}`} aria-pressed={done} onClick={() => toggle(h)}>
                    {done && <motion.span className="hw-burst" aria-hidden="true" initial={{ scale: 0.6, opacity: 1 }} animate={{ scale: 1.8, opacity: 0 }} transition={{ duration: 0.5 }} />}
                    {done && <motion.svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><motion.path d="M20 6 9 17l-5-5" initial={{ pathLength: 0 }} animate={{ pathLength: 1 }} transition={{ duration: 0.3 }} /></motion.svg>}
                  </button>
                  <div className="hw-body">
                    <span className="hw-title">{h.title}</span>
                    <span className="hw-meta">
                      {h.tag && <span className="hw-tag">{h.tag}</span>}
                      {due && <span className={`hw-due ${due.tone}`}>{due.text}</span>}
                      {h.round_id && <Link to={`/rounds/${h.round_id}/review${h.position_key ? `?p=${h.position_key}` : ''}`}>{h.position_key ? '局面を開く' : '局を開く'}</Link>}
                      {others > 0 && <span className="quiet">ほか{others}人が済み</span>}
                    </span>
                  </div>
                  <button className="link danger small hw-del" onClick={() => remove(h)}>{isArmed(h.id) ? '本当に消す' : '消す'}</button>
                </motion.li>
              );
            })}
          </ul>
        </section>
      ))}
      <AnimatePresence>
        {adding && data && <AddSheet sessions={data.sessions} defaultSession={target?.id ?? ''} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); reload(); }} />}
      </AnimatePresence>
      {!adding && <button className="fab" aria-label="宿題を足す" onClick={() => setAdding(true)}>＋</button>}
    </main>
  );
}

const TAGS = ['押し引き', '手組み', '鳴き判断', '立直判断', '守備', '読むもの', 'その他'];

function AddSheet({ sessions, defaultSession, onClose, onSaved }: { sessions: HomeworkData['sessions']; defaultSession: string; onClose: () => void; onSaved: () => void }) {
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
    <>
      <motion.div className="sheet-dim" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.form className="sheet card stack" onSubmit={submit} initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 40, opacity: 0 }} transition={{ duration: 0.3, ease: EASE }}>
        <b>宿題を足す</b>
        <label>やること<input autoFocus required value={title} placeholder="例：東2局の押し引きを自分で考えてくる" onChange={(e) => setTitle(e.target.value)} /></label>
        <div className="chips">{TAGS.map((t) => <button type="button" key={t} className={`chip ${tag === t ? 'on' : ''}`} onClick={() => setTag(tag === t ? '' : t)}>{t}</button>)}</div>
        <div className="grid4">
          <label>勉強会<select value={sid} onChange={(e) => setSid(e.target.value)}><option value="">決めない</option>{sessions.map((s) => <option key={s.id} value={s.id}>{fmtDate(s.held_on)} {s.title}</option>)}</select></label>
          <label>期限<input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
        </div>
        <div className="row between"><button type="button" onClick={onClose}>やめる</button><button className="primary" disabled={busy || !title.trim()}>{busy ? '保存中…' : '足す'}</button></div>
        {err && <p className="bad small">{err}</p>}
      </motion.form>
    </>
  );
}
