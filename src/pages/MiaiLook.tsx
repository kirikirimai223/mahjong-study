// Miai風の解析画面：AIの第一候補と実際の打牌を並べたカード、守備（放銃率）と攻撃（和了率）の表
// 振り返り画面の「表示：Miai風」で、いつもの評価欄の代わりに出す
import { useState, type ReactNode } from 'react';
import type { ReplayFrame } from '../core/replay';
import { Tile } from '../lib/tiles';
import { MIAI_POINTS, decisionMisses, mjaiTile, type MiaiEval, type NagaDecision } from '../lib/naga';
import { addCols, attackRows, cardZoom, defenceRows, evText, lossText, miaiType, rate, sum, type Zoom } from '../lib/miaiLook';
import type { StoredNaga } from './Reviews';

const DEF_COLS = ['上家', '対面', '下家'];
const ATK_COLS = ['リーチ', 'ダマ', '副露'];
const DEF_NAMES = ['上家への放銃率', '対面への放銃率', '下家への放銃率'];
const ATK_NAMES = ['リーチ和了率', 'ダマ和了率', '副露和了率'];
/** 棒の高さの上限（Miai と同じく、放銃率は15%、和了率は30%で天井） */
const DEF_MAX = 0.15;
const ATK_MAX = 0.3;

const shortType = (t: string) => t.replace(/（(.+)）$/, ' $1');

/** 選択肢の見せ方：打牌は牌、立直などは言葉 */
function Opt({ k, cls = 'sm' }: { k: string; cls?: string }) {
  const t = mjaiTile(k);
  if (t != null) return <Tile t={t} cls={cls} />;
  return <b className="mi-word">{({ reach: '立直', hora: '和了', ankan: '暗槓', kakan: '加槓', none: 'スルー', pon: 'ポン', chi: 'チー', daiminkan: '大明槓' } as Record<string, string>)[k] ?? k}</b>;
}

/** 6段階の小さな棒グラフ */
function Bars({ v, max }: { v: number[]; max: number }) {
  return (
    <span className="mi-bars" aria-hidden="true">
      {v.map((x, i) => <i key={i} className={i >= 3 ? 'big' : ''} style={{ height: `${Math.min(1, x / max) * 100}%` }} />)}
    </span>
  );
}

export function MiaiPanel({ head, naga, frame, decision, type, setType, fallback }: {
  head: ReactNode; naga: StoredNaga; frame: ReplayFrame; decision: NagaDecision | undefined;
  type: number; setType: (n: number) => void;
  /** 打牌の判断が無い局面（鳴きの判断・局の終わりなど）では、いつもの評価欄を出す */
  fallback: ReactNode;
}) {
  // 開いた内訳と、槓の判断を見ているかは、その局面のあいだだけ（局面が変わったら閉じる・打牌の判断に戻す）
  const posKey = `${frame.seat}-${frame.discardIndex}-${!!frame.end}`;
  const [opened, setOpened] = useState<{ at: string; z: Zoom | null; kan: boolean }>({ at: posKey, z: null, kan: false });
  const zoom = opened.at === posKey ? opened.z : null;
  const showKan = opened.at === posKey && opened.kan;
  const setZoom = (z: Zoom | null) => setOpened({ at: posKey, z, kan: showKan });
  if (!decision || frame.end) return <>{fallback}</>;
  const mt = miaiType(decision, type);
  // この打牌の前に槓をした（ツモってきた牌で加槓・暗槓した）ときは、その槓の判断にも切り替えられる
  const kanM = mt >= 0 ? decision.kanMiai?.[mt] ?? null : null;
  const onKan = showKan && !!kanM;
  const m = onKan ? kanM : mt >= 0 ? decision.miai![mt] : null;
  const ct = m ? mt : type;
  const name = shortType(naga.types[ct] ?? '');
  const pick = m ? m.pick : (decision.pred[ct] ?? '').replace(/r$/, '');
  const real = m ? m.real : decision.realRiichi ? 'reach' : decision.real.replace(/r$/, '');
  const ok = m ? m.pick === m.real : decisionMisses(decision, ct).length === 0;
  const bad = !onKan && !!decision.loss?.[ct]?.bad;
  const ev = m?.ev[pick];
  const loss = m && m.ev[real] != null && ev != null ? m.ev[real] - ev : null;
  const how = onKan ? '' : frame.tsumogiri ? 'ツモ切り' : '手出し';
  // カードを押すと、その手の放銃率・和了率（守備と攻撃の表の合計）を開く。もう一度押すと閉じる
  const hasTables = !!m && (Object.keys(m.def).length > 0 || Object.keys(m.atk).length > 0);
  const side = (label: string, k: string, note: ReactNode, sub: string, cls: string) => {
    const on = zoom?.kind === 'both' && zoom.key === k;
    return (
      <button type="button" className={`mi-side ${cls} ${on ? 'open' : ''}`} disabled={!hasTables} aria-pressed={on}
        aria-label={`${label}の放銃率と和了率`} onClick={() => setZoom(cardZoom(zoom, k))}>
        <span className="mi-side-head"><small>{label}</small>{note}</span>
        <span className="mi-act"><Opt k={k} cls="md" />{mjaiTile(k) != null && <b>打</b>}<small className="mi-note">{sub}</small></span>
      </button>
    );
  };
  return (
    <div className="card naga compact miai-look" data-kyoku={`${naga.kyoku.kyoku}-${naga.kyoku.honba}`}>
      <div className="naga-head">
        {head}
        <select value={type} onChange={(e) => setType(Number(e.target.value))} aria-label="基準のタイプ">
          {naga.types.map((t, i) => <option key={i} value={i}>基準：{t}</option>)}
        </select>
      </div>
      <div className="mi-body">
        {kanM && (
          <div className="mi-tabs seg-pills" role="tablist" aria-label="どの判断を見るか">
            <button type="button" role="tab" aria-selected={onKan} className={onKan ? 'on' : ''} onClick={() => setOpened({ at: posKey, z: null, kan: true })}>
              {kanM.real === 'ankan' ? '暗槓' : kanM.real === 'kakan' ? '加槓' : '槓'}の判断
            </button>
            <button type="button" role="tab" aria-selected={!onKan} className={!onKan ? 'on' : ''} onClick={() => setOpened({ at: posKey, z: null, kan: false })}>
              嶺上牌のあとの打牌
            </button>
          </div>
        )}
        <div className={`mi-card ${ok ? 'same' : 'vs'}`}>
          {ok ? side(`${name}・一致`, pick, ev != null && <span>E[V] = {evText(ev)}pt</span>, how, 'pick')
            : (
              <>
                {side(name, pick, ev != null && <span>E[V] = {evText(ev)}pt</span>, '', 'pick')}
                <span className="mi-ne" aria-label="違う">≠</span>
                {side(bad ? '悪手' : '不一致', real, loss != null && <span className={bad ? 'neg' : ''}>{lossText(loss)}pt</span>, how, bad ? 'real bad' : 'real')}
              </>
            )}
        </div>
        {m && hasTables ? (
          <div className="mi-grid">
            <Table kind="def" m={m} rows={defenceRows(m)} zoom={zoom} setZoom={setZoom} />
            <Table kind="atk" m={m} rows={attackRows(m)} zoom={zoom} setZoom={setZoom} />
          </div>
        ) : (
          <p className="quiet small mi-none">{m
            ? 'この解析には和了率・放銃率が入っていません（Miaiから書き出しなおしたファイルか、解析のURLから取り込むと出ます）'
            : '守備・攻撃の表は、Miaiの解析を取り込んだ局面で出ます（前に取り込んだMiaiの解析は、URLを貼り直すと出ます）'}</p>
        )}
      </div>
    </div>
  );
}

/** 守備（放銃率）・攻撃（和了率）の表。行の牌を押すと合計、枠を押すとその列の内訳を開く */
function Table({ kind, m, rows, zoom, setZoom }: { kind: 'def' | 'atk'; m: MiaiEval; rows: string[]; zoom: Zoom | null; setZoom: (z: Zoom | null) => void }) {
  const data = kind === 'def' ? m.def : m.atk;
  const cols = kind === 'def' ? DEF_COLS : ATK_COLS;
  const max = kind === 'def' ? DEF_MAX : ATK_MAX;
  if (!rows.length) return <div className="mi-table" />;
  // カードから開いたとき（both）は、守備・攻撃の両方の表で合計を開く
  const open = zoom && (zoom.kind === kind || zoom.kind === 'both') && data[zoom.key] ? zoom : null;
  const tap = (z: Zoom) => setZoom(open && open.kind === kind && open.key === z.key && open.col === z.col ? null : z);
  return (
    <div className={`mi-table ${kind}`}>
      <div className="mi-tr mi-th"><b>{kind === 'def' ? '守備' : '攻撃'}</b>{cols.map((c) => <span key={c}>{c}</span>)}</div>
      {rows.map((k) => (
        <div key={k} className={`mi-tr ${k === m.pick ? 'pick' : ''} ${k === m.real ? 'real' : ''} ${open?.key === k ? 'on' : ''}`}>
          <button className="mi-k" onClick={() => tap({ kind, key: k, col: null })} aria-label={kind === 'def' ? '総合放銃率' : '総合和了率'}>
            <Opt k={k} />{kind === 'atk' && <small>{rate(m.p[k])}</small>}
          </button>
          {data[k].map((v, ci) => (
            <button key={ci} className="mi-td" disabled={!v} onClick={() => v && tap({ kind, key: k, col: ci })} aria-label={(kind === 'def' ? DEF_NAMES : ATK_NAMES)[ci]}>
              {v && <Bars v={v} max={max} />}
            </button>
          ))}
        </div>
      ))}
      {open && <ZoomBox kind={kind} m={m} z={open} close={() => setZoom(null)} />}
    </div>
  );
}

/** 内訳：打点ごとの率の棒と数字 */
function ZoomBox({ kind, m, z, close }: { kind: 'def' | 'atk'; m: MiaiEval; z: Zoom; close: () => void }) {
  const cols = (kind === 'def' ? m.def : m.atk)[z.key];
  const v = z.col == null ? addCols(cols) : cols[z.col] ?? [0, 0, 0, 0, 0, 0];
  const label = z.col == null ? (kind === 'def' ? '総合放銃率' : '総合和了率') : (kind === 'def' ? DEF_NAMES : ATK_NAMES)[z.col];
  const max = kind === 'def' ? DEF_MAX : ATK_MAX;
  return (
    <div className={`mi-zoom ${kind === 'def' ? 'bad' : 'good'}`} onClick={close} role="dialog" aria-label={label}>
      <div className="mi-zoom-head"><Opt k={z.key} /><span>{label}</span><b>{rate(sum(v))}</b></div>
      <div className="mi-zoom-bars">
        {v.map((x, i) => (
          <div key={i}><span>{rate(x)}</span><i className={i >= 3 ? 'big' : ''} style={{ height: `${Math.round(Math.min(1, x / max) * 56)}px` }} /><small>{MIAI_POINTS[i]}</small></div>
        ))}
      </div>
    </div>
  );
}
