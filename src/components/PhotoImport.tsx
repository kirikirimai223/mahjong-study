// 終局図の写真から局を作る（局の入力画面の「写真」から開く）。
// 1. 写真を選ぶ → 2. 読み取り（Claude）→ 3. 読み違いを直し、鳴いた時期と結果を入れる → 局のデータにしてエディタへ
import { useEffect, useState } from 'react';
import type { EditorData } from '../editor/main';
import { tileName, type Seat, type Tile as TileCode } from '../core/types';
import { Tile, useTileCss } from '../lib/tiles';
import { readPhoto } from '../lib/photoRead';
import { CHAT_PROMPT, parsePastedRead } from '../lib/photoPrompt';
import { copyText } from '../lib/data';
import {
  draftFromRead, editorAsIs, editorFromDraft, fromOfSideways, PhotoError, POS_LABEL, POSITIONS, removeMeld, rotateDraft, seatIssues, seatOfPos,
  type After, type Draft, type DraftMeld, type DraftMeldKind,
} from '../lib/photoBoard';

const PALETTE: TileCode[][] = [
  [11, 12, 13, 14, 15, 16, 17, 18, 19, 51],
  [21, 22, 23, 24, 25, 26, 27, 28, 29, 52],
  [31, 32, 33, 34, 35, 36, 37, 38, 39, 53],
  [41, 42, 43, 44, 45, 46, 47],
];
const KIND_LABEL: Record<DraftMeldKind, string> = { chi: 'チー', pon: 'ポン', daiminkan: '大明槓', kakan: '加槓', ankan: '暗槓' };

type Zone = 'river' | 'hand' | 'meld' | 'dora';
/** 選んでいる牌。insert なら、パレットの牌をその位置に入れていく */
type Sel = { seat: Seat; zone: Zone; meld?: number; i: number; insert: boolean };
/** 「鳴いたあと最初に切った牌」を選んでいる副露 */
type Picking = { seat: Seat; meld: number; field: 'after' | 'ponAfter' };

export function PhotoImport({ base, onApply, onClose }: {
  base: EditorData;
  onApply: (data: EditorData, randomHands: Seat[], pending?: { seat: Seat; text: string }[]) => Promise<void>;
  onClose: () => void;
}) {
  useTileCss();
  const names = base.names;
  const dealer = (Number(base.setup.kyoku) % 4) as Seat;
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [bottom, setBottom] = useState<Seat>((base.me ?? 0) as Seat);
  const [reading, setReading] = useState<number | null>(null); // 読み取りを始めた時刻
  const [now, setNow] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [err, setErr] = useState<{ msg: string; seat?: Seat } | null>(null);
  const [busy, setBusy] = useState(false);
  const [bigPhoto, setBigPhoto] = useState(false);
  const [pasted, setPasted] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!file) return;
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  useEffect(() => {
    if (reading === null) return;
    const id = window.setInterval(() => setNow(performance.now()), 500);
    return () => window.clearInterval(id);
  }, [reading]);

  async function read() {
    if (!file) return;
    setErr(null); setReading(performance.now()); setNow(performance.now());
    try {
      const r = await readPhoto(file);
      setDraft(draftFromRead(r, bottom));
    } catch (e) { setErr({ msg: e instanceof Error ? e.message : String(e) }); }
    setReading(null);
  }

  /** Claude のアプリで読み取った結果を貼って読む（料金がかからない方法） */
  function fromPaste() {
    setErr(null);
    try { setDraft(draftFromRead(parsePastedRead(pasted), bottom)); } catch (e) { setErr({ msg: e instanceof Error ? e.message : String(e) }); }
  }

  /** 下書きを直す（コピーを直して入れ替える） */
  const edit = (fn: (d: Draft) => void) => { setErr(null); setDraft((d) => { if (!d) return d; const c = structuredClone(d); fn(c); return c; }); };

  // ---------- 牌の選択とパレット ----------
  function tilesAt(d: Draft, s: Sel): TileCode[] | { tile: TileCode; riichi: boolean }[] {
    if (s.zone === 'dora') return d.dora;
    if (s.zone === 'river') return d.seats[s.seat].river;
    if (s.zone === 'hand') return d.seats[s.seat].hand;
    return d.seats[s.seat].melds[s.meld!].tiles;
  }
  function putTile(t: TileCode) {
    if (!sel || !draft) return;
    edit((d) => {
      const arr = tilesAt(d, sel);
      const item = sel.zone === 'river' ? { tile: t, riichi: false } : t;
      if (sel.insert) (arr as unknown[]).splice(sel.i, 0, item);
      else if (sel.zone === 'river') (arr as { tile: TileCode }[])[sel.i].tile = t;
      else (arr as TileCode[])[sel.i] = t;
      if (sel.zone === 'hand') d.seats[sel.seat].handVisible = true;
      if (sel.zone === 'meld') {
        const m = d.seats[sel.seat].melds[sel.meld!];
        if (m.called === undefined || !m.tiles.includes(m.called)) m.called = m.kind === 'ankan' ? undefined : m.tiles[0];
      }
      // 河に牌を入れたら、それより後ろを指す「鳴いたあとの牌」もずらす
      if (sel.zone === 'river' && sel.insert) shiftAfters(d, sel.seat, sel.i, +1);
    });
    const len = tilesAt(draft, sel).length + (sel.insert ? 1 : 0);
    if (sel.insert) setSel({ ...sel, i: sel.i + 1 });
    else setSel(sel.i + 1 < len ? { ...sel, i: sel.i + 1 } : null);
  }
  function delTile() {
    if (!sel) return;
    edit((d) => {
      (tilesAt(d, sel) as unknown[]).splice(sel.i, 1);
      if (sel.zone === 'river') shiftAfters(d, sel.seat, sel.i, -1);
    });
    setSel(null);
  }
  const tap = (s: Sel) => {
    if (picking && s.zone === 'river' && s.seat === picking.seat) {
      edit((d) => { d.seats[picking.seat].melds[picking.meld][picking.field] = s.i; });
      setPicking(null);
      return;
    }
    setSel((cur) => (cur && cur.seat === s.seat && cur.zone === s.zone && cur.meld === s.meld && cur.i === s.i && !cur.insert ? null : s));
  };
  const isSel = (s: Omit<Sel, 'insert'>) => !!sel && !sel.insert && sel.seat === s.seat && sel.zone === s.zone && sel.meld === s.meld && sel.i === s.i;

  // ---------- 局にする ----------
  async function apply() {
    if (!draft) return;
    setErr(null); setBusy(true);
    try {
      const { data, randomHands } = editorFromDraft(draft, base);
      await onApply(data, randomHands);
    } catch (e) {
      setErr(e instanceof PhotoError ? { msg: e.message, seat: e.seat } : { msg: e instanceof Error ? e.message : String(e) });
    }
    setBusy(false);
  }

  /** 鳴いた時期は入れずに、写真のとおりにエディタへ入れる（副露はエディタで入れる） */
  async function applyAsIs() {
    if (!draft) return;
    setErr(null); setBusy(true);
    try {
      const { data, randomHands, pending } = editorAsIs(draft, base);
      await onApply(data, randomHands, pending);
    } catch (e) {
      setErr({ msg: e instanceof Error ? e.message : String(e) });
    }
    setBusy(false);
  }

  const elapsed = reading === null ? 0 : Math.max(0, (now - reading) / 1000);

  // ---------- 1. 写真を選ぶ ----------
  if (!draft) {
    return (
      <section className="photo-import card stack">
        <div className="row between"><b>終局図の写真から入力</b><button className="small-btn" onClick={onClose}>閉じる</button></div>
        <p className="quiet small">局が終わったときの卓を、真上から1枚撮ってください（4人の河・手牌・鳴いた牌・ドラ表示牌が写るように）。読み取ったあと、鳴いた時期と結果を入れると牌譜になります。写真はこの画面で見比べるのに使います（Claude のアプリで読み取るときは、選ばなくても進めます）。</p>
        <label className="photo-pick">
          <input type="file" accept="image/*" hidden disabled={reading !== null} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setFile(f); setErr(null); } }} />
          {preview ? <img src={preview} alt="選んだ写真" /> : <span>写真を選ぶ・撮る</span>}
        </label>
        <label>写真の手前に座っている人
          <select value={bottom} onChange={(e) => setBottom(Number(e.target.value) as Seat)} disabled={reading !== null}>
            {names.map((n, s) => <option key={s} value={s}>{n}{s === dealer ? '（親）' : ''}</option>)}
          </select>
        </label>
        <p className="quiet small">右の人が下家、奥が対面、左が上家になります。</p>
        <div className="photo-way">
          <b>Claude のアプリで読み取る<small className="free">無料</small></b>
          <ol className="small">
            <li>
              <button className="small-btn" onClick={async () => { setCopied(await copyText(CHAT_PROMPT)); }}>{copied ? 'コピーしました' : '読み取り用の指示をコピー'}</button>
            </li>
            <li>Claude のアプリ（claude.ai）で新しいチャットを開き、この写真を添付して、コピーした指示を貼って送る</li>
            <li>返ってきた返事をまるごとコピーして、下に貼る</li>
          </ol>
          <textarea rows={4} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Claude の返事（```json … ```）を貼る" aria-label="読み取り結果を貼る" />
          <button className="primary" disabled={!pasted.trim() || reading !== null} onClick={fromPaste}>貼った結果を読み込む</button>
        </div>
        <div className="photo-way">
          <b>このアプリで自動で読み取る<small className="quiet"> APIキーの設定が必要・1枚10〜40円ほど</small></b>
          <button disabled={!file || reading !== null} onClick={read}>
            {reading !== null ? `読み取っています… ${elapsed.toFixed(0)}秒` : '写真を読み取る'}
          </button>
          {reading !== null && <p className="quiet small">1分ほどかかります。この画面のままお待ちください。</p>}
        </div>
        {err && <p className="bad small">{err.msg}</p>}
      </section>
    );
  }

  // ---------- 2. 確かめて直す ----------
  const r = draft.result;
  const otherSeats = (s: Seat) => ([0, 1, 2, 3] as Seat[]).filter((x) => x !== s);
  return (
    <section className="photo-import card stack">
      <div className="row between"><b>読み取った終局図</b><button className="small-btn" onClick={onClose}>閉じる</button></div>
      <div className="photo-head">
        {preview && <img src={preview} alt="写真" className={bigPhoto ? 'big' : ''} onClick={() => setBigPhoto((v) => !v)} />}
        <div className="stack grow">
          <p className="quiet small">写真と見比べて、読み違いを直してください。牌をタップすると差し替え・削除ができます。<b>鳴いた副露には「鳴いたあと最初に切った牌」</b>を選んでください（手番の順に並べるのに使います）。</p>
          {draft.notes && <p className="small note">読み取りのメモ：{draft.notes}</p>}
          <label className="small">写真の手前の人
            <select value={seatOfPos(bottom, 'bottom')} onChange={(e) => { const nb = Number(e.target.value) as Seat; setDraft(rotateDraft(draft, nb - bottom)); setBottom(nb); setSel(null); setPicking(null); }}>
              {names.map((n, s) => <option key={s} value={s}>{n}</option>)}
            </select>
          </label>
        </div>
      </div>

      {POSITIONS.map((p) => {
        const s = seatOfPos(bottom, p);
        const b = draft.seats[s];
        const issues = seatIssues(draft, s);
        const afterMarks = new Map<number, string>();
        b.melds.forEach((m, mi) => { for (const a of [m.after, m.kind === 'kakan' ? m.ponAfter : undefined]) if (typeof a === 'number') afterMarks.set(a, `${mi + 1}`); });
        const pickHere = picking?.seat === s;
        return (
          <div key={p} className={`photo-seat${err?.seat === s ? ' bad-seat' : ''}${pickHere ? ' picking' : ''}`}>
            <div className="ps-head"><b>{POS_LABEL[p]}：{names[s]}</b>{s === dealer && <small className="dealer">親</small>}</div>
            <div className="ps-row">
              <span className="ps-lab">河</span>
              <div className="ps-tiles">
                {b.river.map((x, i) => (
                  <button key={i} className={`tbtn${isSel({ seat: s, zone: 'river', i }) ? ' on' : ''}${pickHere ? ' pick' : ''}`} onClick={() => tap({ seat: s, zone: 'river', i, insert: false })}
                    aria-label={`河の${i + 1}枚目 ${tileName(x.tile)}${x.riichi ? '（立直）' : ''}`}>
                    <Tile t={x.tile} cls={`sm${x.riichi ? ' yoko' : ''}`} />
                    {afterMarks.has(i) && <i className="after-mark">鳴{afterMarks.get(i)}</i>}
                  </button>
                ))}
                {pickHere && <button className="tbtn pick end" onClick={() => { edit((d) => { d.seats[s].melds[picking!.meld][picking!.field] = b.river.length; }); setPicking(null); }}>最後のあと</button>}
                <button className="add" onClick={() => setSel({ seat: s, zone: 'river', i: b.river.length, insert: true })} aria-label="河に足す">＋</button>
              </div>
            </div>
            <div className="ps-row">
              <span className="ps-lab">手牌</span>
              <div className="ps-tiles">
                {b.handVisible && b.hand.map((t, i) => (
                  <button key={i} className={`tbtn${isSel({ seat: s, zone: 'hand', i }) ? ' on' : ''}`} onClick={() => tap({ seat: s, zone: 'hand', i, insert: false })}><Tile t={t} cls="sm" /></button>
                ))}
                {!b.handVisible && <small className="quiet">写っていない（見えていない牌から補います）</small>}
                <button className="add" onClick={() => setSel({ seat: s, zone: 'hand', i: b.hand.length, insert: true })} aria-label="手牌に足す">＋</button>
                {b.handVisible && <button className="link small" onClick={() => edit((d) => { d.seats[s].hand = []; d.seats[s].handVisible = false; })}>写っていない</button>}
              </div>
            </div>
            <div className="ps-row">
              <span className="ps-lab">副露</span>
              <div className="stack grow">
                {b.melds.map((m, mi) => (
                  <MeldRow key={mi} draft={draft} seat={s} mi={mi} m={m} names={names} sel={sel} picking={picking}
                    onTile={(i) => tap({ seat: s, zone: 'meld', meld: mi, i, insert: false })}
                    onAdd={() => setSel({ seat: s, zone: 'meld', meld: mi, i: m.tiles.length, insert: true })}
                    onKind={(k) => edit((d) => {
                      const x = d.seats[s].melds[mi];
                      x.kind = k;
                      if (k === 'ankan') { x.from = undefined; x.called = undefined; } else {
                        if (k === 'chi') x.from = ((s + 3) % 4) as Seat;
                        if (x.called === undefined) x.called = x.tiles[0];
                      }
                      if (k === 'kakan' && x.ponAfter === undefined) x.ponAfter = null;
                    })}
                    onFrom={(f) => edit((d) => { d.seats[s].melds[mi].from = f; })}
                    onPick={(field) => setPicking(picking && picking.seat === s && picking.meld === mi && picking.field === field ? null : { seat: s, meld: mi, field })}
                    onDelete={() => { edit((d) => removeMeld(d, s, mi)); setSel(null); setPicking(null); }} />
                ))}
                <button className="small-btn" onClick={() => { edit((d) => { d.seats[s].melds.push({ kind: 'pon', tiles: [], from: ((s + 3) % 4) as Seat, after: null }); }); setSel({ seat: s, zone: 'meld', meld: b.melds.length, i: 0, insert: true }); }}>副露を足す</button>
              </div>
            </div>
            {pickHere && picking && (
              <div className="pick-panel small">
                <span>{names[s]}の{picking.meld + 1}つ目の副露の、鳴いたあと最初に切った牌を、上の河からタップ。</span>
                {otherSeats(s).flatMap((o) => draft.seats[o].melds.map((om, oi) => ({ o, om, oi }))).filter(({ om }) => om.kind !== 'ankan' && om.from === s).map(({ o, om, oi }) => (
                  <button key={`${o}-${oi}`} className="small-btn" onClick={() => { edit((d) => { d.seats[s].melds[picking.meld][picking.field] = { seat: o, meld: oi }; }); setPicking(null); }}>
                    {names[o]}に{KIND_LABEL[om.kind]}された牌（{om.called ? tileName(om.called) : '?'}）
                  </button>
                ))}
                <button className="link small" onClick={() => setPicking(null)}>やめる</button>
              </div>
            )}
            {issues.length > 0 && <ul className="ps-issues small">{issues.map((x) => <li key={x}>{x}</li>)}</ul>}
          </div>
        );
      })}

      <div className="photo-seat">
        <div className="ps-row">
          <span className="ps-lab">ドラ</span>
          <div className="ps-tiles">
            {draft.dora.map((t, i) => <button key={i} className={`tbtn${isSel({ seat: 0, zone: 'dora', i }) ? ' on' : ''}`} onClick={() => tap({ seat: 0, zone: 'dora', i, insert: false })}><Tile t={t} cls="sm" /></button>)}
            <button className="add" onClick={() => setSel({ seat: 0, zone: 'dora', i: draft.dora.length, insert: true })} aria-label="ドラ表示牌を足す">＋</button>
          </div>
        </div>
      </div>

      {sel && (
        <div className="photo-palette">
          <div className="row wrap small">
            <b className="grow">{sel.insert ? 'パレットの牌を入れていきます' : '差し替える牌を選ぶ'}</b>
            {!sel.insert && <button className="small-btn" onClick={() => setSel({ ...sel, insert: true })}>この前に入れる</button>}
            {!sel.insert && sel.zone === 'river' && (
              <button className="small-btn" onClick={() => edit((d) => { const rv = d.seats[sel.seat].river; const on = !rv[sel.i].riichi; rv.forEach((x) => { x.riichi = false; }); rv[sel.i].riichi = on; })}>立直（横向き）</button>
            )}
            {!sel.insert && sel.zone === 'meld' && (() => {
              const m = draft.seats[sel.seat].melds[sel.meld!];
              return m.kind !== 'ankan' && (
                <button className="small-btn" onClick={() => edit((d) => {
                  const x = d.seats[sel.seat].melds[sel.meld!];
                  x.called = x.tiles[sel.i];
                  if (x.kind !== 'chi') x.from = fromOfSideways(sel.seat, sel.i, x.tiles.length) ?? x.from;
                })}>鳴いた牌（横向き）にする</button>
              );
            })()}
            {!sel.insert && <button className="small-btn danger" onClick={delTile}>削除</button>}
            <button className="small-btn" onClick={() => setSel(null)}>閉じる</button>
          </div>
          {PALETTE.map((row, ri) => (
            <div key={ri} className="pal-row">
              {row.map((t) => <button key={t} className="tbtn" onClick={() => putTile(t)} aria-label={tileName(t)}><Tile t={t} cls="sm" /></button>)}
            </div>
          ))}
        </div>
      )}

      <div className="photo-result stack">
        <b>結果</b>
        <div className="seg">
          {(['ryukyoku', 'tsumo', 'ron'] as const).map((k) => (
            <button key={k} className={r.kind === k ? 'on' : ''} onClick={() => edit((d) => { d.result = defaultResult(d, k, bottom); })}>{k === 'ryukyoku' ? '流局' : k === 'tsumo' ? 'ツモ和了' : 'ロン和了'}</button>
          ))}
        </div>
        {r.kind !== 'ryukyoku' && (
          <div className="row wrap">
            <label>和了した人
              <select value={r.winner} onChange={(e) => edit((d) => { d.result = defaultResult(d, r.kind, bottom, Number(e.target.value) as Seat); })}>
                {names.map((n, s) => <option key={s} value={s}>{n}</option>)}
              </select>
            </label>
            {r.kind === 'ron' && (
              <label>放銃した人
                <select value={r.from} onChange={(e) => edit((d) => { if (d.result.kind === 'ron') d.result.from = Number(e.target.value) as Seat; })}>
                  {otherSeats(r.winner).map((s) => <option key={s} value={s}>{names[s]}</option>)}
                </select>
              </label>
            )}
          </div>
        )}
        {r.kind !== 'ryukyoku' && (
          <div className="ps-row">
            <span className="ps-lab">和了牌</span>
            <div className="ps-tiles">
              {winChoices(draft).map((t, i) => (
                <button key={`${t}-${i}`} className={`tbtn${r.winTile === t ? ' on' : ''}`} onClick={() => edit((d) => { if (d.result.kind !== 'ryukyoku') d.result.winTile = t; })}><Tile t={t} cls="sm" /></button>
              ))}
              {!winChoices(draft).length && <small className="quiet">和了した人の手牌を入れると選べます</small>}
            </div>
          </div>
        )}
        <p className="quiet small">
          {r.kind === 'ron' ? 'ロン牌は、放銃した人の河の最後の牌になります（河に無ければ足します）。' : r.kind === 'tsumo' ? '和了牌は手牌から抜いて、最後のツモにします。' : '流局：全員が河を切り終えたところで終わります。'}
          点数・役・収支は、このあとエディタの「結果」で入れられます。
        </p>
      </div>

      {err && <p className="bad">{err.seat !== undefined ? `${names[err.seat]}：` : ''}{err.msg}</p>}
      <div className="row wrap">
        <button className="primary" disabled={busy} onClick={apply}>{busy ? '組んでいます…' : 'この内容で局を作る'}</button>
        <button disabled={busy} onClick={applyAsIs}>このまま入れて、鳴いた時期はエディタで直す</button>
        <button onClick={() => { setDraft(null); setSel(null); setPicking(null); setErr(null); }}>写真を選び直す</button>
      </div>
      <p className="quiet small">「このまま入れて…」は、鳴いた時期や和了牌が入っていなくても、河・手牌・副露・ドラを写真のとおりにエディタへ入れます。鳴かれた牌は仮に鳴かれた家の河の最後に置くので、エディタで位置を直してください。</p>
      <p className="quiet small">写真からは配牌・ツモの順番・ツモ切りかどうかは分からないので、矛盾しないようにランダムで補います（振り返りの「一部ランダムで補完」）。いまの局の入力は置き換わります。</p>
    </section>
  );
}

/** 結果を切り替えたときの既定値（和了牌は手牌の最後の牌、ロンは河の最後の牌） */
function defaultResult(d: Draft, kind: 'ryukyoku' | 'tsumo' | 'ron', fallback: Seat, chosen?: Seat): Draft['result'] {
  if (kind === 'ryukyoku') return { kind };
  const cur = d.result;
  // 和了者：選んだ人、今の和了者、手牌が1枚多い人の順
  const extra = ([0, 1, 2, 3] as Seat[]).find((s) => d.seats[s].handVisible && d.seats[s].hand.length + 3 * d.seats[s].melds.length === 14);
  const winner = chosen ?? (cur.kind !== 'ryukyoku' ? cur.winner : extra ?? fallback);
  const hand = d.seats[winner].hand;
  const extraTile = hand.length + 3 * d.seats[winner].melds.length === 14 ? hand[hand.length - 1] : null;
  if (kind === 'tsumo') return { kind, winner, winTile: extraTile };
  const from = cur.kind === 'ron' && cur.from !== winner ? cur.from : (((winner + 3) % 4) as Seat);
  const rv = d.seats[from].river;
  return { kind, winner, from, winTile: extraTile ?? rv[rv.length - 1]?.tile ?? null };
}

/** 和了牌の候補：和了者の手牌（ロンなら放銃者の河の最後の牌も） */
function winChoices(d: Draft): TileCode[] {
  const r = d.result;
  if (r.kind === 'ryukyoku') return [];
  const out = [...new Set(d.seats[r.winner].hand)];
  if (r.kind === 'ron') { const rv = d.seats[r.from].river; const last = rv[rv.length - 1]; if (last && !out.includes(last.tile)) out.push(last.tile); }
  return out;
}

/** 河に牌を入れた・消したとき、その位置より後ろを指している「鳴いたあとの牌」をずらす */
function shiftAfters(d: Draft, seat: Seat, at: number, by: number) {
  const fix = (a: After | undefined) => (typeof a === 'number' && a >= at + (by < 0 ? 1 : 0) ? a + by : a);
  for (const m of d.seats[seat].melds) { m.after = fix(m.after) ?? null; if (m.kind === 'kakan') m.ponAfter = fix(m.ponAfter) ?? null; }
}

function MeldRow({ draft, seat, mi, m, names, sel, picking, onTile, onAdd, onKind, onFrom, onPick, onDelete }: {
  draft: Draft; seat: Seat; mi: number; m: DraftMeld; names: string[]; sel: Sel | null; picking: Picking | null;
  onTile: (i: number) => void; onAdd: () => void; onKind: (k: DraftMeldKind) => void; onFrom: (s: Seat) => void;
  onPick: (field: 'after' | 'ponAfter') => void; onDelete: () => void;
}) {
  const sideIdx = m.called === undefined ? -1 : m.tiles.indexOf(m.called);
  const afterText = (a: After | undefined) => {
    if (a == null) return null;
    if (typeof a === 'number') {
      const rv = draft.seats[seat].river;
      return a >= rv.length ? '河を切り終えたあと' : `河の${a + 1}枚目（${tileName(rv[a].tile)}）`;
    }
    const om = draft.seats[a.seat]?.melds[a.meld];
    return `${names[a.seat]}に鳴かれた牌${om?.called ? `（${tileName(om.called)}）` : ''}`;
  };
  const fields: ('after' | 'ponAfter')[] = m.kind === 'kakan' ? ['ponAfter', 'after'] : ['after'];
  const others = ([0, 1, 2, 3] as Seat[]).filter((x) => x !== seat);
  const label = { after: m.kind === 'kakan' ? '加槓のあと' : m.kind === 'ankan' ? '槓のあと' : '鳴いたあと', ponAfter: 'ポンのあと' };
  return (
    <div className="meld-row">
      <div className="ps-tiles">
        {m.tiles.map((t, i) => (
          <button key={i} className={`tbtn${sel && !sel.insert && sel.seat === seat && sel.zone === 'meld' && sel.meld === mi && sel.i === i ? ' on' : ''}`} onClick={() => onTile(i)}>
            <Tile t={t} cls={`sm${i === sideIdx ? ' yoko' : ''}`} />
          </button>
        ))}
        <button className="add" onClick={onAdd} aria-label="副露に牌を足す">＋</button>
      </div>
      <div className="row wrap small">
        <select value={m.kind} onChange={(e) => onKind(e.target.value as DraftMeldKind)} aria-label="副露の種類">
          {(Object.keys(KIND_LABEL) as DraftMeldKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
        </select>
        {m.kind !== 'ankan' && (
          <select value={m.from ?? ''} onChange={(e) => onFrom(Number(e.target.value) as Seat)} disabled={m.kind === 'chi'} aria-label="誰から鳴いたか">
            {m.from === undefined && <option value="">誰から？</option>}
            {others.map((s) => <option key={s} value={s}>{names[s]}から</option>)}
          </select>
        )}
        <button className="link small danger" onClick={onDelete}>この副露を消す</button>
      </div>
      {fields.map((f) => {
        const on = picking?.seat === seat && picking.meld === mi && picking.field === f;
        const t = afterText(m[f]);
        return (
          <div key={f} className="row wrap small after-row">
            <span>{label[f]}最初に切った牌：</span>
            <b className={t ? '' : 'bad'}>{t ?? '未入力'}</b>
            <button className={`small-btn${on ? ' on' : ''}`} onClick={() => onPick(f)}>{on ? '選んでいます…' : '選ぶ'}</button>
          </div>
        );
      })}
    </div>
  );
}
