// プレイヤー別のスタッツと名寄せ
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { errorText } from '../lib/supabase';
import { BAD_P, MIAI_BAD_P } from '../lib/naga';
import { buildReports, GOOD_WAIT, personResolver, type AiRow, type PlayerReport, type PlayerStats, type Ratio } from '../lib/playerStats';
import { deletePerson, loadPlayerData, mergeNames, removeAlias, renamePerson, type PlayerData } from '../lib/playerData';
import { IconBack } from '../components/icons';
import { buildWeakness } from '../lib/weakness';
import { PlayerWeakness } from './PlayerWeakness';

const PREF = 'players.analyzedOnly';
const MODE = (n: 3 | 4) => (n === 4 ? '四人打ち' : '三人打ち');

/** 読み込みと集計（解析済みの局だけか、で切り替え） */
function usePlayers() {
  const [data, setData] = useState<PlayerData | null>(null);
  const [err, setErr] = useState('');
  const [analyzedOnly, setAnalyzedOnly] = useState(() => localStorage.getItem(PREF) !== '0');
  const reload = () => loadPlayerData().then(setData, (e) => setErr(errorText(e)));
  useEffect(() => { reload(); }, []);
  const resolve = useMemo(() => (data ? personResolver(data.people, data.aliases) : (x: string) => x), [data]);
  const reports = useMemo(() => (data ? buildReports(data.inputs, resolve, analyzedOnly) : null), [data, resolve, analyzedOnly]);
  const setOnly = (v: boolean) => { setAnalyzedOnly(v); localStorage.setItem(PREF, v ? '1' : '0'); };
  return { data, err, setErr, reports, analyzedOnly, setOnly, reload, resolve };
}

function OnlyToggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check small">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      解析（NAGA・極雀・Miai・epsilon）を取り込んだ局だけで数える
    </label>
  );
}
const total = (r: PlayerReport) => r.byPlayers[4].stats.rounds + r.byPlayers[3].stats.rounds;

export function Players() {
  const { data, err, setErr, reports, analyzedOnly, setOnly, reload } = usePlayers();
  const [picked, setPicked] = useState<string[]>([]);
  const [into, setInto] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [q, setQ] = useState('');
  const list = useMemo(() => [...(reports?.values() ?? [])].sort((a, b) => total(b) - total(a) || a.key.localeCompare(b.key)), [reports]);
  const people = new Set(data?.people.map((p) => p.name));
  const shown = list.filter((r) => !q.trim() || [r.key, ...r.names].some((n) => n.includes(q.trim())));

  const toggle = (k: string) => {
    const next = picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k];
    setPicked(next);
    // まとめ先の名前は、選んだ中の名寄せ済みの人、なければ最初に選んだ名前
    if (!into || !next.includes(into)) setInto(next.find((x) => people.has(x)) ?? next[0] ?? '');
  };
  async function merge() {
    if (!data || picked.length < 1) return;
    setBusy(true); setMsg('');
    try {
      // 名寄せ済みの人を選んだときは、その人の名前（とそこに含まれる名前）ごとまとめる
      const names = picked.flatMap((k) => (people.has(k) ? [k] : reports?.get(k)?.names ?? [k]));
      await mergeNames(names, into, data);
      setMsg(`${picked.join('・')} を「${into.trim()}」としてまとめました`);
      setPicked([]); setInto('');
      await reload();
    } catch (e) { setErr(errorText(e)); }
    setBusy(false);
  }

  return (
    <main className="players">
      <h2>プレイヤー</h2>
      <OnlyToggle value={analyzedOnly} onChange={setOnly} />
      {err && <p className="bad">{err}</p>}
      {!reports && !err && <p className="quiet">読み込み中…</p>}
      {reports && list.length === 0 && <p className="quiet">{analyzedOnly ? '解析を取り込んだ局がまだありません。' : '牌譜のある局がまだありません。'}</p>}
      {list.length > 0 && <input className="search" type="search" value={q} placeholder="名前で絞り込む" onChange={(e) => setQ(e.target.value)} />}
      <p className="quiet small">同じ人の別の名前（リアル麻雀で付けた名前・別アカウントなど）は、チェックして「同一人物としてまとめる」で成績を1つにできます。</p>
      <ul className="list">
        {shown.map((r) => (
          <li key={r.key} className="card row between player-row">
            <input type="checkbox" aria-label={`${r.key}を選ぶ`} checked={picked.includes(r.key)} onChange={() => toggle(r.key)} />
            <Link to={`/players/${encodeURIComponent(r.key)}`} className="link-card grow">
              <b>{r.key}{people.has(r.key) && <small className="tag">名寄せ</small>}</b>
              {r.names.some((n) => n !== r.key) && <small className="quiet">{r.names.join('・')}</small>}
              <small className="quiet">
                {([4, 3] as const).filter((n) => r.byPlayers[n].stats.rounds).map((n) => `${MODE(n)} ${r.byPlayers[n].stats.games}半荘・${r.byPlayers[n].stats.rounds}局`).join('／')}
              </small>
            </Link>
          </li>
        ))}
      </ul>
      {picked.length > 0 && (
        <div className="card stack merge-bar">
          <b>{picked.length}つの名前を同一人物としてまとめる</b>
          <small className="quiet">{picked.join('・')}</small>
          <label>まとめた人の名前<input value={into} onChange={(e) => setInto(e.target.value)} list="merge-names" /></label>
          <datalist id="merge-names">{picked.map((p) => <option key={p} value={p} />)}</datalist>
          <div className="row">
            <button className="primary grow" disabled={busy || !into.trim()} onClick={merge}>{busy ? 'まとめています…' : '同一人物としてまとめる'}</button>
            <button onClick={() => { setPicked([]); setInto(''); }}>やめる</button>
          </div>
        </div>
      )}
      {msg && <p className="flash-inline">{msg}</p>}
    </main>
  );
}

const pct = (r: Ratio) => (r.d ? `${((r.n / r.d) * 100).toFixed(1)}%` : '―');
const num = (n: number) => n.toLocaleString('ja-JP');
function Row({ label, value, sub }: { label: ReactNode; value: string; sub?: string }) {
  return <tr><th>{label}</th><td className="v">{value}</td><td className="quiet">{sub}</td></tr>;
}
const RatioRow = ({ label, r }: { label: string; r: Ratio }) => <Row label={label} value={pct(r)} sub={r.d ? `${num(r.n)}/${num(r.d)}` : ''} />;

function StatsTable({ st }: { st: PlayerStats }) {
  const avg = (x: { sum: number; n: number }, digits = 0) => (x.n ? (x.sum / x.n).toLocaleString('ja-JP', { maximumFractionDigits: digits, minimumFractionDigits: digits }) : '―');
  return (
    <>
      <h3>概要</h3>
      <table className="stats"><tbody>
        <RatioRow label="和了率" r={st.win} />
        <RatioRow label="放銃率" r={st.dealIn} />
        <RatioRow label="立直率" r={st.riichi} />
        <RatioRow label="副露率" r={st.furo} />
        <Row label="平均打点" value={avg(st.winPoints)} sub={`和了 ${num(st.winPoints.n)} 回`} />
        <Row label="平均和了巡目" value={avg(st.winTurn, 2)} sub={`和了 ${num(st.winTurn.n)} 回`} />
        <RatioRow label="流局時聴牌率" r={st.drawTenpai} />
      </tbody></table>

      <h3>立直</h3>
      <table className="stats"><tbody>
        <RatioRow label="先制率" r={st.riichiFirst} />
        <RatioRow label="追っかけ率" r={st.riichiChase} />
        <RatioRow label="追っかけられ率" r={st.riichiChased} />
        <RatioRow label="良形率" r={st.riichiGood} />
        <RatioRow label="フリテン立直率" r={st.riichiFuriten} />
        <RatioRow label="立直後和了率" r={st.riichiWin} />
        <RatioRow label="立直後放銃率" r={st.riichiDealIn} />
      </tbody></table>
      <p className="quiet small">
        先制：立直時に他家の立直がまだない。追っかけ：他家の立直の後に立直。追っかけられ：自分の立直の後に他家が立直。
        良形：立直時点で自分から見た待ち牌の残りが{GOOD_WAIT}枚以上（自分の手牌・全員の河と副露・ドラ表示牌を除いた数）。
        フリテン：待ち牌を自分で捨てている。手牌をランダムで組んだ家は良形・フリテンを数えません。
      </p>

      <h3>和了時</h3>
      <table className="stats"><tbody>
        <RatioRow label="ツモ" r={st.winTsumo} />
        <RatioRow label="立直" r={st.winRiichi} />
        <RatioRow label="副露" r={st.winFuro} />
        <RatioRow label="ダマ（門前・立直なし）" r={st.winDama} />
      </tbody></table>

      <h3>放銃時</h3>
      <table className="stats"><tbody>
        <RatioRow label="立直中" r={st.dealInRiichi} />
        <RatioRow label="副露中" r={st.dealInFuro} />
        <RatioRow label="ダマ（門前・立直なし）" r={st.dealInDama} />
        <RatioRow label="立直者へ" r={st.dealInToRiichi} />
        <RatioRow label="副露者へ" r={st.dealInToFuro} />
        <RatioRow label="ダマへ" r={st.dealInToDama} />
        <Row label="平均放銃打点" value={avg(st.dealInPoints)} sub={`放銃 ${num(st.dealInPoints.n)} 回`} />
      </tbody></table>
    </>
  );
}

function AiTable({ rows, discards }: { rows: AiRow[]; discards: number }) {
  if (!rows.length) return <p className="quiet">この人の家を解析した局はまだありません。</p>;
  const cell = (n: number, d: number) => (d ? <td className="v"><b>{((n / d) * 100).toFixed(1)}%</b><small className="quiet">{num(n)}/{num(d)}</small></td> : <td className="quiet">―</td>);
  return (
    <>
      <table className="stats ai">
        <thead><tr><th>モデル</th><th>一致率</th><th>悪手率</th><th>判定率</th></tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.type}><th>{r.type}<small className="quiet">解析 {r.rounds}局</small></th>{cell(r.match, r.n)}{cell(r.bad, r.n)}{cell(r.judged, discards)}</tr>)}
        </tbody>
      </table>
      <p className="quiet small">
        一致率：打牌・立直・槓・鳴きの判断のうち、AIがいちばん高く評価した手と同じだった割合。
        悪手率：NAGAの損失の見積もりがある判断は「損失悪手」（予測損失が大きく、その予測が確かな手）だった割合。Miaiはサイトと同じで、実際の手をMiaiが選ぶ割合が{Math.round(MIAI_BAD_P * 100)}%未満だった割合。ほかは、AIと違い、しかも実際の手をAIが選ぶ割合が{Math.round(BAD_P * 100)}%未満だった割合。
        判定率：対象の局でのこの人の打牌（{num(discards)}打）のうち、そのモデルが評価を出した打牌の割合（解析していない局・家、評価の無い打牌の分だけ下がる）。
      </p>
    </>
  );
}

export function PlayerPage() {
  const { name = '' } = useParams();
  const key = name;
  const nav = useNavigate();
  const { data, err, setErr, reports, analyzedOnly, setOnly, reload, resolve } = usePlayers();
  const rep = reports?.get(key);
  const weak = useMemo(() => (data ? buildWeakness(data.inputs, resolve, analyzedOnly) : null), [data, resolve, analyzedOnly]);
  const [mode, setMode] = useState<3 | 4 | null>(null);
  const [adding, setAdding] = useState('');
  const [rename, setRename] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const person = data?.people.find((p) => p.name === key);
  const aliases = person ? data!.aliases.filter((a) => a.player_id === person.id).map((a) => a.alias) : [];
  const modes = rep ? ([4, 3] as const).filter((n) => rep.byPlayers[n].stats.rounds) : [];
  const m = mode && modes.includes(mode as 3 | 4) ? mode : modes[0] ?? 4;
  const p = rep?.byPlayers[m];
  // 足せる名前：この人以外として数えている名前（名寄せ済みの人も含む）
  const others = [...(reports?.keys() ?? [])].filter((k) => k !== key).sort();

  async function run(f: () => Promise<unknown>) {
    setBusy(true);
    try { await f(); await reload(); } catch (e) { setErr(errorText(e)); }
    setBusy(false);
  }
  const addName = () => data && adding && run(async () => {
    const names = data.people.some((x) => x.name === adding) ? [adding] : reports?.get(adding)?.names ?? [adding];
    await mergeNames([...names, ...(person ? [] : rep?.names ?? [key])], key, data);
    setAdding('');
  });
  const doRename = () => person && rename?.trim() && rename.trim() !== key && run(async () => {
    await renamePerson(person.id, rename);
    nav(`/players/${encodeURIComponent(rename.trim())}`, { replace: true });
    setRename(null);
  });

  return (
    <main className="players">
      <p className="small"><Link to="/players" className="back-link"><IconBack />プレイヤー一覧</Link></p>
      <h2>{key}</h2>
      <OnlyToggle value={analyzedOnly} onChange={setOnly} />
      {err && <p className="bad">{err}</p>}
      {!reports && !err && <p className="quiet">読み込み中…</p>}

      {reports && (
        <section className="card stack alias-box">
          <div className="row between"><b>この人として数える名前</b>{person && <small className="tag">名寄せ</small>}</div>
          <div className="chips">
            {(person ? aliases : rep?.names ?? [key]).map((n) => (
              <span key={n} className="chip-static">
                {n}
                {person && <button className="link small" disabled={busy} title="この名前を外す" onClick={() => run(() => removeAlias(n))}>×</button>}
              </span>
            ))}
          </div>
          <div className="row">
            <select className="grow" value={adding} onChange={(e) => setAdding(e.target.value)}>
              <option value="">同一人物の名前を足す…</option>
              {others.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
            <button disabled={busy || !adding} onClick={addName}>足す</button>
          </div>
          {person && (rename === null
            ? <div className="row"><button className="link small" onClick={() => setRename(key)}>名前を変える</button><button className="link small danger" disabled={busy} onClick={() => run(async () => { await deletePerson(person.id); nav('/players'); })}>名寄せをやめる</button></div>
            : <div className="row"><input value={rename} onChange={(e) => setRename(e.target.value)} /><button disabled={busy} onClick={doRename}>変更</button><button onClick={() => setRename(null)}>やめる</button></div>)}
        </section>
      )}

      {reports && !rep && <p className="quiet">{analyzedOnly ? 'この人の、解析を取り込んだ局はありません。' : 'この人の局はありません。'}</p>}
      {rep && p && (
        <>
          {modes.length > 1 && (
            <div className="seg">
              {modes.map((n) => <button key={n} className={n === m ? 'on' : ''} onClick={() => setMode(n)}>{MODE(n)}</button>)}
            </div>
          )}
          <p className="quiet small">
            {analyzedOnly ? '解析済みの' : '記録した'} {num(p.stats.games)} 半荘（{num(p.stats.rounds)} 局）に基づく{modes.length === 1 ? `（${MODE(m)}）` : ''}
          </p>
          {weak && <PlayerWeakness data={weak} who={key} players={m} />}
          <StatsTable st={p.stats} />
          <h3>モデルごとの一致率・悪手率・判定率</h3>
          <AiTable rows={p.ai} discards={p.discards} />
        </>
      )}
    </main>
  );
}
