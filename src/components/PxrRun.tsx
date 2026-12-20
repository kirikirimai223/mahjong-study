// jandemy の中で pxr を動かす画面（試作）：半荘の牌譜を、選んだ人の目で解析させ、局ごとの解析として保存する
import { useEffect, useState } from 'react';
import { aiName } from '../lib/aiName';
import { isSanma } from '../lib/mikiri';
import { roundLabel } from '../lib/miaiJob';
import { PXR_TYPE } from '../lib/pxr';
import type { PxrProgress, PxrRound } from '../lib/pxrEngine';
import { errorText, supabase } from '../lib/supabase';

const progressText = (p: PxrProgress) => {
  if (p.stage === 'download') return `pxrのモデルを読み込んでいます（${Math.round((p.done / p.total) * 100)}%）`;
  if (p.stage === 'start') return 'pxrを準備しています';
  return `解析しています（${p.done}/${p.total}局）`;
};

export function PxrAnalyze({ rounds, onDone }: { rounds: { id: string; kyoku: number; honba: number }[]; onDone: (msg: string) => void }) {
  const [games, setGames] = useState<PxrRound[] | null>(null);
  const [seat, setSeat] = useState(0);
  const [prog, setProg] = useState<PxrProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    void (async () => {
      const r = rounds.length ? await supabase.from('study_rounds').select('id, kyoku, honba, tenhou_json').in('id', rounds.map((x) => x.id)) : { data: [], error: null };
      if (!live) return;
      if (r.error) { setErr(errorText(r.error)); return; }
      setGames(((r.data ?? []) as { id: string; kyoku: number; honba: number; tenhou_json: unknown }[]).filter((x) => x.tenhou_json)
        .sort((a, b) => a.kyoku - b.kyoku || a.honba - b.honba).map((x) => ({ id: x.id, kyoku: x.kyoku, honba: x.honba, json: x.tenhou_json })));
    })();
    return () => { live = false; };
  }, [rounds]);
  const names = ((games?.[0]?.json as { name?: string[] } | undefined)?.name ?? []).map((n, i) => n || `${'東南西北'[i]}家`);

  async function run() {
    if (!games?.length) return;
    setBusy(true); setErr('');
    try {
      const { analyzePxr } = await import('../lib/pxrEngine');
      const r = await analyzePxr(games, seat, names, setProg);
      const bad = r.failed.map((f) => roundLabel(f.round.kyoku, f.round.honba)).join('・');
      if (!r.done) throw new Error(r.failed[0]?.error ?? '解析できる局がありませんでした');
      onDone(`${r.done}局に ${aiName(PXR_TYPE)} の解析（${names[seat]}）を付けました（${r.workers}つ同時で${(r.ms / 1000).toFixed(1)}秒）${bad ? `。${bad}は解析できませんでした（${r.failed[0].error}）` : ''}`);
    } catch (e) { setErr(errorText(e)); }
    setProg(null); setBusy(false);
  }

  if (!games) return <small className="quiet">{err || '牌譜を読み込んでいます'}</small>;
  if (!games.length) return <small className="quiet">牌譜のある局がありません</small>;
  if (isSanma(games[0].json)) return <small className="quiet">pxrは四人麻雀だけに対応しています</small>;
  return (
    <div className="miai-run pxr-run">
      <div className="row wrap">
        <select value={seat} disabled={busy} onChange={(e) => setSeat(Number(e.target.value))} aria-label="解析する人">
          {names.map((n, i) => <option key={i} value={i}>{n}</option>)}
        </select>
        <button type="button" disabled={busy} onClick={() => void run()}>pxr で解析する</button>
      </div>
      {prog && <small role="status">{progressText(prog)}</small>}
      {err && <p className="error">{err}</p>}
      <p className="small quiet">打牌・立直・鳴きの推奨度と、他家の聴牌率が出ます。期待値（pt）と和了率は出ません。半荘戦用のAIなので、東風戦では参考程度に見てください</p>
      <p className="small quiet miai-credit">
        モデル：<a href="https://github.com/ShintaroMinami/pxr-mahjong" target="_blank" rel="noreferrer">pxr-mahjong by Shintaro Minami</a>（<a href="/pxr/LICENSE.txt" target="_blank" rel="noreferrer">CC BY-NC 4.0、変換して使用</a>）。
        計算はこの端末の中でします（初めてのときだけ約40MBを読み込みます）
      </p>
    </div>
  );
}
