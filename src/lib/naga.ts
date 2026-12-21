// NAGAの解析レポート（JSON）から、各打牌の「実際の打牌」と「NAGAの推奨」を取り出す。
// レポートの形：https://naga.dmv.nico/reports/{report_id}.json（pred[局][局面]、局面は Mjai のメッセージ）
// アプリからは /api/naga-report?id=… を通して読む（ブラウザから直接は読めないため）

/** 牌の並び（NAGAの打牌評価の34要素の順）：1m〜9m, 1p〜9p, 1s〜9s, 東南西北白發中 */
const ORDER = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${n}m`),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${n}p`),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${n}s`),
  'E', 'S', 'W', 'N', 'P', 'F', 'C',
];
const HONOR: Record<string, number> = { E: 41, S: 42, W: 43, N: 44, P: 45, F: 46, C: 47 };

/** Mjai の牌名 → アプリの牌の番号（11〜19 萬子、21〜29 筒子、31〜39 索子、41〜47 字牌、51〜53 赤五） */
export function mjaiTile(p: string): number | null {
  if (HONOR[p]) return HONOR[p];
  const m = /^([1-9])([mps])(r?)$/.exec(p);
  if (!m) return null;
  const suit = { m: 1, p: 2, s: 3 }[m[2] as 'm' | 'p' | 's'];
  return m[3] ? 50 + suit : suit * 10 + Number(m[1]);
}
/** 赤五を普通の五として比べる */
const kindKey = (p: string) => p.replace(/r$/, '');

export type NagaCandidate = { tile: string; p: number };
/** 1打ごとの判断（タイプごとに並ぶ） */
export type NagaDecision = {
  seat: number;
  /** その家の何打目か（0から。振り返りの局面と同じ数え方） */
  discardIndex: number;
  real: string;
  /** タイプごとの推奨打牌（Mjai の牌名） */
  pred: (string | null)[];
  /** タイプごとの、実際に切った牌の評価（0〜1） */
  realP: (number | null)[];
  /** タイプごとの、評価の高い候補（5%以上、最大3つ） */
  top: NagaCandidate[][];
  /** タイプごとの、立直する評価（0〜1。立直できない局面は null） */
  riichi: (number | null)[];
  /** タイプごとの、牌ごとの評価（0.5%以上。赤五は普通の五にまとめる）。前の版で取り込んだものには無い */
  dist?: Record<string, number>[];
  /** 実際に立直したか */
  realRiichi?: boolean;
  /** タイプごとの、槓の判断（skip・ankan・kakan の評価 0〜1）。槓できる局面だけ */
  kan?: (Record<string, number> | null)[];
  /** 実際の槓（しなければ skip） */
  realKan?: string;
  /** タイプごとの、実際の行動の予測損失と損失悪手か（NAGAの損失の見積もりがあるタイプだけ。2026年12月の更新から） */
  loss?: (NagaLoss | null)[];
  /** タイプごとの、Miai の悪手か（bad の決め方は Tally を見る）。Miai のタイプで、2026年12月21日より後に取り込んだものだけ */
  bad?: (boolean | null)[];
  /** タイプごとの、牌ごとの予測損失（pt）。損失の見積もりがあるタイプだけ */
  lossDist?: (Record<string, number> | null)[];
  /** タイプごとの、素の推奨度（補正前）での [実際の打牌, 推奨打牌] の評価。損失の見積もりがあるタイプだけ（類似度（素）・打牌推奨度悪手率のもと） */
  rawP?: ([number, number] | null)[];
  /** 打牌する家から見た、ほかの家の聴牌率と放銃の危険度（NAGAのレポートにあるときだけ。タイプに依らない） */
  others?: NagaOther[];
  /** この局面での、4家それぞれの終局と順位の見込み・待ち（NAGAのレポートにあるときだけ。タイプに依らない） */
  outlook?: NagaOutlook;
  /** タイプごとの、Miai の詳しい評価（期待値・和了率・放銃率）。Miai のタイプで、2026年12月18日より後に取り込んだものだけ */
  miai?: (MiaiEval | null)[];
  /** タイプごとの、この打牌の前にした槓（ツモってきた牌での加槓・暗槓）の判断の Miai の詳しい評価。槓をした局面で、Miai のタイプだけ */
  kanMiai?: (MiaiEval | null)[];
};
/**
 * Miai の詳しい評価（Miai風の解析画面で使う）。選択肢の名前は、打牌なら牌（赤五は普通の五）、立直は reach、ほかは hora・ankan など
 * pick：Miai の第一候補。real：実際に選んだもの。p：選ぶ確率。ev：期待値（E[V]、順位点の pt）
 * atk：和了率 [リーチ, ダマ, 副露] × 打点 [1000, 2000, 4000, 8000, 12000, 18000]（0〜1）
 * def：手牌の牌ごとの放銃率 [上家, 対面, 下家] × 打点6段階（0〜1。その家が居なければ null）
 */
export type MiaiEval = {
  pick: string; real: string;
  p: Record<string, number>; ev: Record<string, number>;
  atk: Record<string, number[][]>; def: Record<string, (number[] | null)[]>;
};
/** 打点の段階（Miai の放銃率・和了率の内訳） */
export const MIAI_POINTS = [1000, 2000, 4000, 8000, 12000, 18000];
/**
 * 打牌する家から見た、ほかの1家の見積もり（NAGAの tenpai_s/t/k・danger_s/t/k）。
 * tenpai：聴牌している確率（0〜1）。danger：牌ごとの放銃の危険度（0〜1。その家にいちばん危ない牌が 1 近くになる相対の値。0.001 未満は省く）
 */
/** by：見積もったAI（無ければNAGA） */
export type NagaOther = { seat: number; tenpai: number | null; danger: Record<string, number>; by?: 'pxr' };
/**
 * 局面ごとの、4家それぞれの見込み（NAGAの end_type・game_rank・machi）。並びは席の番号（0〜3）。
 * end：この局の終わり方 [和了, 放銃, 横移動, 流局]（0〜1）。rank：半荘の最終順位 [1位, 2位, 3位, 4位]（0〜1）。
 * waits：聴牌している家の待ち（Mjai の牌名。聴牌していない家は空）
 */
export type NagaOutlook = { end?: number[][]; rank?: number[][]; waits?: string[][] };
/**
 * NAGAの損失の見積もり（予測損失・損失悪手）。pt は表示の単位（アナンタ・ニシキは段位pt、ウロボロスはその配分の pt）。
 * 損失の見積もりがあるタイプでは、dist・top・realP は補正推奨度（予測損失で補正した推奨度）になる
 */
/** conf：悪手確信度（0〜1。この版より前に取り込んだものには無い） */
export type NagaLoss = { pt: number; bad: boolean; conf?: number };
/** 打牌に対する、ほかの家の鳴きの判断 */
export type NagaCall = {
  /** 鳴ける家 */
  seat: number;
  /** 打牌した家と、その家の何打目か（振り返りの局面と同じ） */
  from: number;
  discardIndex: number;
  tile: string;
  /** タイプごとの評価（skip・chi_low・chi_mid・chi_high・pon・daiminkan の 0〜1） */
  opts: (Record<string, number> | null)[];
  /** 実際にしたこと */
  real: string;
  /** タイプごとの、実際の行動の予測損失と損失悪手か（損失の見積もりがあるタイプだけ） */
  loss?: (NagaLoss | null)[];
  /** タイプごとの、Miai の悪手か（NagaDecision の bad と同じ） */
  bad?: (boolean | null)[];
};
/**
 * Miai のサイトと同じ数え方をした、1局の判断の数（n）・第一候補と同じ数（match）・悪手の数（bad）。seat は解析した家。
 * サイトは、立直と立直宣言牌、槓とそのあとの打牌、ツモ和了も、それぞれ1つの判断として数え、選べる手が1つだけの判断（立直の後のツモ切りなど）は数えない。
 * 悪手は、実際の選択を Miai が選ぶ確率が1%未満のもの（https://riichi.miai.moe/understand）
 */
export type Tally = { seat: number; n: number; match: number; bad: number };
/** lossUnit：タイプごとの予測損失の単位（損失の見積もりの無いタイプは null） */
export type NagaKyoku = { kyoku: number; honba: number; decisions: NagaDecision[]; calls?: NagaCall[]; lossUnit?: (string | null)[]; tally?: (Tally | null)[] };

/** 鳴き・槓の判断の名前 */
export const ACTION_NAME: Record<string, string> = { hora: 'ロン', skip: 'スルー', chi_low: 'チー（下）', chi_mid: 'チー（嵌）', chi_high: 'チー（上）', pon: 'ポン', daiminkan: '明槓', ankan: '暗槓', kakan: '加槓' };
const HURO_KEY: Record<string, string> = { 0: 'skip', 1: 'chi_low', 2: 'chi_mid', 3: 'chi_high', 4: 'pon', 5: 'daiminkan' };
const KAN_KEY: Record<string, string> = { 0: 'skip', 1: 'ankan', 2: 'kakan' };
const toOpts = (o: Record<string, number> | null | undefined, names: Record<string, string>) =>
  o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [names[k] ?? k, Math.round((v / 10000) * 1000) / 1000])) : null;
/** いちばん評価の高い選択 */
export const bestOf = (o: Record<string, number> | null | undefined) => (o ? Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null : null);
export type NagaSummary = { reportId: string; types: string[]; kyokus: NagaKyoku[] };

/** 解析一覧・レポート画面のURLから report_id を取り出す */
export function nagaReportId(url: string): string | null {
  const m = /[?&]report_id=([0-9A-Za-z_-]+)/.exec(url) ?? /\/reports\/([0-9A-Za-z_-]+)\.json/.exec(url);
  return m ? m[1] : null;
}

type Entry = {
  huro?: Record<string, (Record<string, number> | null)[]>;
  kan?: (Record<string, number> | null)[];
  info: { msg: { type: string; actor?: number; target?: number; consumed?: string[]; pai?: string; bakaze?: string; kyoku?: number; honba?: number; real_dahai?: string; pred_dahai?: (string | null)[] } };
  dahai_pred?: (number[] | null)[];
  dahai_detail?: (number[][] | null)[];
  reach?: (number | null)[];
  // 損失の見積もり（2026年12月の更新から）。値の並びは [補正推奨度, 第一候補以上である確率, 悪手確信度, 予測損失]（scale 倍の整数）
  dahai_adj?: (((number | null)[][]) | null)[];
  dahai_loss?: (((number | null)[][]) | null)[];
  eval_real?: (number[] | null)[];
  huro_real?: Record<string, (number[] | null)[]>;
  // 視点の席ごとの、下家（s）・対面（t）・上家（k）の聴牌率と、34種の牌の放銃の危険度（確率 × 10000 の整数）
  tenpai_s?: number[]; tenpai_t?: number[]; tenpai_k?: number[];
  danger_s?: number[][]; danger_t?: number[][]; danger_k?: number[][];
  // 終局の見込み end_type[和了・放銃・横移動・流局][席]、最終順位の見込み game_rank[席][順位]（確率 × 10000 の整数）、待ち machi{席: 34種の番号}
  end_type?: number[][]; game_rank?: number[][]; machi?: Record<string, number[]>;
};
type EvalType = { bad_rule?: { loss_ge?: number; conf_ge?: number; adj_lt?: number }; pt_mult?: number; rank_pt?: number[]; pt_label?: string };
type Report = { naga_types: Record<string, string>; pred: Entry[][]; eval_info?: { scale?: number; types?: Record<string, EvalType> } };

/** 37 牌の並び（34 種の後に赤五）→ 牌の名前（赤五は普通の五） */
const kind37 = (i: number) => (i < 34 ? ORDER[i] : ['5m', '5p', '5s'][i - 34]);
/** 予測損失の単位。天鳳七段の配分なら段位pt、ほかはその配分を書く */
function lossUnit(t: EvalType): string {
  if (t.pt_label) return t.pt_label;
  const r = t.rank_pt;
  if (!r || r.join() === '3,1.5,0,-4.5') return '段位pt';
  const m = t.pt_mult ?? 30;
  return `pt（${r.map((v) => { const n = Math.round(v * m); return `${n >= 0 ? '+' : ''}${n}`; }).join('/')}）`;
}
/** タイプごとの、損失の見積もりの読み方（値の無いタイプは null） */
function evalReader(report: Report, keys: string[]) {
  const scale = report.eval_info?.scale ?? 10000;
  return keys.map((k) => {
    const t = report.eval_info?.types?.[k];
    if (!t) return null;
    const mult = t.pt_mult ?? 30;
    const rule = t.bad_rule ?? {};
    const pt = (raw: number) => Math.round(Math.max(0, raw / scale) * mult * 100) / 100;
    const loss = (v: number[] | null | undefined): NagaLoss | null => {
      if (!v || v.length < 4) return null;
      const [adj, , conf, l] = v.map((x) => x / scale);
      // 損失悪手：予測損失が下限以上で、その予測が確か（確信度が線以上）。補正推奨度で決める形のタイプは、補正推奨度が線未満
      const bad = rule.loss_ge != null && rule.conf_ge != null ? l >= rule.loss_ge && conf >= rule.conf_ge : rule.adj_lt != null ? adj < rule.adj_lt && l > 0 : false;
      return { pt: pt(v[3]), bad, conf: Math.round(conf * 1000) / 1000 };
    };
    /** 打牌の補正推奨度（赤五・立直の分を牌ごとに足す）と、牌ごとの予測損失（その牌の打ち方のうち補正推奨度がいちばん高いもの） */
    const dahai = (e: Entry, ti: number) => {
      const adj = e.dahai_adj?.[ti];
      if (!adj) return null;
      const dist = new Map<string, number>();
      const best = new Map<string, [number, number]>();
      adj.forEach((row, r) => row.forEach((v, i) => {
        if (v == null) return;
        const k = kind37(i);
        dist.set(k, (dist.get(k) ?? 0) + v / scale);
        const l = e.dahai_loss?.[ti]?.[r]?.[i];
        if (l != null && (!best.has(k) || v > best.get(k)![0])) best.set(k, [v, l]);
      }));
      return { dist, loss: Object.fromEntries([...best].map(([k, [, l]]) => [k, pt(l)])) };
    };
    return { unit: lossUnit(t), loss, dahai };
  });
}
/** 同じ判断に2つの見積もりがあるとき（槓のあとの打牌など）、悪い方を残す */
const worse = (a: NagaLoss | null | undefined, b: NagaLoss | null | undefined) => (!a ? b ?? null : !b ? a : a.bad !== b.bad ? (a.bad ? a : b) : a.pt >= b.pt ? a : b);

/** 評価の配列 → 牌ごとの確率（赤五は普通の五にまとめる） */
function distribution(e: Entry, ti: number): Map<string, number> | null {
  const out = new Map<string, number>();
  const plain = e.dahai_pred?.[ti];
  if (plain) {
    plain.forEach((v, i) => { if (v) out.set(ORDER[i], v / 10000); });
    return out;
  }
  const detail = e.dahai_detail?.[ti];
  if (detail) {
    // アナンタ・ウロボロス：[通常の打牌, 立直しての打牌] × 37（34種の後に赤五 5mr・5pr・5sr）
    for (const row of detail) row.forEach((v, i) => {
      if (!v) return;
      const k = i < 34 ? ORDER[i] : ['5m', '5p', '5s'][i - 34];
      out.set(k, (out.get(k) ?? 0) + v / 10000);
    });
    return out;
  }
  return null;
}
function riichiP(e: Entry, ti: number): number | null {
  const r = e.reach?.[ti];
  if (typeof r === 'number') return r / 10000;
  const detail = e.dahai_detail?.[ti];
  if (detail && detail[1]) { const s = detail[1].reduce((a, b) => a + b, 0); return s > 0 ? s / 10000 : null; }
  return null;
}

/** その局面で、打牌する家（actor）から見たほかの家の聴牌率と危険度。NAGAの画面と同じく、actor の行を読む */
function othersOf(e: Entry, actor: number): NagaOther[] | undefined {
  const out: NagaOther[] = [];
  for (const [x, r] of [['s', 1], ['t', 2], ['k', 3]] as const) {
    const tp = e[`tenpai_${x}`]?.[actor];
    const row = e[`danger_${x}`]?.[actor];
    if (tp == null && !row) continue;
    const danger: Record<string, number> = {};
    row?.forEach((v, i) => { const p = Math.round(v / 10) / 1000; if (p >= 0.001 && ORDER[i]) danger[ORDER[i]] = p; });
    out.push({ seat: (actor + r) % 4, tenpai: tp == null ? null : Math.round(tp / 10) / 1000, danger });
  }
  return out.length ? out : undefined;
}

/** その局面の、4家の終局・順位の見込みと待ち（NAGAの画面の「状況」と同じ値） */
function outlookOf(e: Entry): NagaOutlook | undefined {
  const r3 = (v: number) => Math.round(v / 10) / 1000;
  const out: NagaOutlook = {};
  if (e.end_type?.length === 4) out.end = [0, 1, 2, 3].map((seat) => e.end_type!.map((row) => r3(row[seat] ?? 0)));
  if (e.game_rank?.length === 4) out.rank = e.game_rank.map((row) => row.map(r3));
  if (e.machi) out.waits = [0, 1, 2, 3].map((seat) => (e.machi![seat] ?? []).map((i) => ORDER[i]).filter(Boolean));
  return out.end || out.rank || out.waits ? out : undefined;
}

/** レポート全体から、局ごとの打牌の判断を取り出す */
export function extractNaga(report: Report, reportId: string): NagaSummary {
  const keys = Object.keys(report.naga_types).sort((a, b) => Number(a) - Number(b));
  const types = keys.map((k) => report.naga_types[k]);
  const ev = evalReader(report, keys);
  const hasEval = ev.some(Boolean);
  const kyokus: NagaKyoku[] = [];
  for (const entries of report.pred) {
    const start = entries[0]?.info.msg;
    if (!start || start.type !== 'start_kyoku') continue;
    const ba = ['E', 'S', 'W', 'N'].indexOf(start.bakaze ?? 'E');
    const kyoku: NagaKyoku = { kyoku: ba * 4 + ((start.kyoku ?? 1) - 1), honba: start.honba ?? 0, decisions: [], calls: [] };
    if (hasEval) kyoku.lossUnit = ev.map((x) => x?.unit ?? null);
    const count = [0, 0, 0, 0];
    const pending: (NagaDecision | null)[] = [null, null, null, null];
    // 槓をした局面の判断は、嶺上牌をツモった後の打牌の判断に付けて残す
    const carry: ({ kan: (Record<string, number> | null)[]; realKan: string; loss?: (NagaLoss | null)[] } | null)[] = [null, null, null, null];
    let calls: NagaCall[] = []; // 直前の打牌に対する鳴きの判断（次の出来事で、したかどうかが決まる）
    const closeCalls = (m: Entry['info']['msg']) => {
      for (const c of calls) {
        if ((m.type === 'chi' || m.type === 'pon' || m.type === 'daiminkan') && m.actor === c.seat) c.real = m.type === 'chi' ? chiKind(m.pai ?? '', m.consumed ?? []) : m.type;
        kyoku.calls!.push(c);
      }
      calls = [];
    };
    for (const e of entries.slice(1)) {
      const m = e.info.msg;
      const actor = m.actor ?? -1;
      if (calls.length && m.type !== 'reach_accepted' && m.type !== 'dora') closeCalls(m);
      if (m.type === 'reach' && pending[actor]) pending[actor]!.realRiichi = true;
      if ((m.type === 'ankan' || m.type === 'kakan') && pending[actor]) {
        carry[actor] = { kan: pending[actor]!.kan ?? [], realKan: m.type, loss: pending[actor]!.loss };
        pending[actor] = null;
      }
      if ((m.type === 'tsumo' || m.type === 'chi' || m.type === 'pon') && (e.dahai_pred || e.dahai_detail)) {
        const pred = keys.map((_, ti) => m.pred_dahai?.[ti] ?? null);
        // 損失の見積もりがあるタイプは、推奨度を補正推奨度に入れ替える（NAGAの画面と同じ。第一候補は変わらない）
        const adj = keys.map((_, ti) => ev[ti]?.dahai(e, ti) ?? null);
        const dists = keys.map((_, ti) => adj[ti]?.dist ?? distribution(e, ti));
        pending[actor] = {
          seat: actor, discardIndex: count[actor], real: m.real_dahai ?? '', pred,
          realP: [], // 実際の打牌が分かってから埋める
          top: dists.map((d) => (d ? [...d].filter(([, p]) => p >= 0.05).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([tile, p]) => ({ tile, p: Math.round(p * 1000) / 1000 })) : [])),
          riichi: keys.map((_, ti) => riichiP(e, ti)),
          dist: dists.map((d) => Object.fromEntries([...(d ?? new Map())].filter(([, p]) => p >= 0.005).map(([t, p]) => [t, Math.round(p * 1000) / 1000]))),
        };
        // 評価の分布は実際の打牌の評価を出すのにだけ使う
        (pending[actor] as NagaDecision & { _d?: (Map<string, number> | null)[] })._d = dists;
        // 損失の見積もりがあるタイプは、素の推奨度も実際の打牌が分かるまで持っておく
        if (adj.some(Boolean)) (pending[actor] as NagaDecision & { _raw?: (Map<string, number> | null)[] })._raw = keys.map((_, ti) => (adj[ti] ? distribution(e, ti) : null));
        const others = othersOf(e, actor);
        if (others) pending[actor]!.others = others;
        const outlook = outlookOf(e);
        if (outlook) pending[actor]!.outlook = outlook;
        if (e.kan) { pending[actor]!.kan = e.kan.map((o) => toOpts(o, KAN_KEY)); pending[actor]!.realKan = 'skip'; }
        if (hasEval) {
          const loss = keys.map((_, ti) => ev[ti]?.loss(e.eval_real?.[ti]) ?? null);
          if (loss.some(Boolean)) pending[actor]!.loss = loss;
          if (adj.some(Boolean)) pending[actor]!.lossDist = adj.map((a) => a?.loss ?? null);
        }
        if (carry[actor]) {
          const c = carry[actor]!;
          pending[actor]!.kan = c.kan; pending[actor]!.realKan = c.realKan;
          if (c.loss) pending[actor]!.loss = keys.map((_, ti) => worse(c.loss![ti], pending[actor]!.loss?.[ti]));
          carry[actor] = null;
        }
      } else if (m.type === 'dahai' && actor >= 0) {
        const d = pending[actor] as (NagaDecision & { _d?: (Map<string, number> | null)[]; _raw?: (Map<string, number> | null)[] }) | null;
        if (d) {
          if (!d.real) d.real = m.pai ?? '';
          const r3 = (v: number | undefined) => Math.round((v ?? 0) * 1000) / 1000;
          d.realP = (d._d ?? []).map((dist) => (dist ? r3(dist.get(kindKey(d.real))) : null));
          if (d._raw) d.rawP = d._raw.map((raw, ti) => (raw ? [r3(raw.get(kindKey(d.real))), r3(d.pred[ti] ? raw.get(kindKey(d.pred[ti]!)) : undefined)] : null));
          delete d._d; delete d._raw;
          kyoku.decisions.push(d);
        }
        pending[actor] = null;
        // この打牌に対する、ほかの家の鳴きの判断
        for (const [seat, per] of Object.entries(e.huro ?? {})) {
          const c: NagaCall = { seat: Number(seat), from: actor, discardIndex: count[actor], tile: m.pai ?? '', opts: keys.map((_, ti) => toOpts(per[ti], HURO_KEY)), real: 'skip' };
          if (hasEval) {
            const loss = keys.map((_, ti) => ev[ti]?.loss(e.huro_real?.[seat]?.[ti]) ?? null);
            if (loss.some(Boolean)) c.loss = loss;
          }
          calls.push(c);
        }
        count[actor]++;
      }
    }
    if (calls.length) closeCalls({ type: 'end' });
    kyokus.push(kyoku);
  }
  return { reportId, types, kyokus };
}

/** 手牌（アプリの牌の番号）のうち、その家への放銃の危険度が高い牌を高い順に（同じ種類は1つにまとめる。危険度 0 の牌は出さない） */
export function riskyTiles(o: NagaOther, hand: number[], n = 3): { tile: number; p: number }[] {
  const seen = new Set<string>();
  const out: { tile: number; p: number }[] = [];
  for (const t of hand) {
    const k = tileToMjai(t);
    if (seen.has(k)) continue;
    seen.add(k);
    const p = o.danger[k] ?? 0;
    if (p > 0) out.push({ tile: t, p });
  }
  return out.sort((a, b) => b.p - a.p).slice(0, n);
}

/** 実際の打牌が、そのタイプの推奨と同じか（赤五は区別しない） */
export const agrees = (d: NagaDecision, ti: number) => d.pred[ti] != null && kindKey(d.pred[ti]!) === kindKey(d.real);
/** そのタイプに損失の見積もり（予測損失・損失悪手）があるか */
export const hasLoss = (x: { loss?: (NagaLoss | null)[] }, ti: number) => !!x.loss?.[ti];

/** アプリのサーバー経由でレポートを読む */
export async function fetchNagaReport(reportId: string): Promise<Report> {
  const res = await fetch(`/api/naga-report?id=${encodeURIComponent(reportId)}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error ?? `レポートを読めませんでした（${res.status}）`);
  return body as Report;
}

/** その牌（アプリの牌の番号）を切る評価。dist が無ければ候補から探す */
export function probOf(d: NagaDecision, ti: number, tile: number): number | null {
  const name = tileToMjai(tile);
  if (d.dist?.[ti]) return d.dist[ti][name] ?? 0;
  const c = d.top[ti]?.find((x) => kindKey(x.tile) === name);
  return c ? c.p : null;
}
/** アプリの牌の番号 → Mjai の牌名（赤五は普通の五） */
export function tileToMjai(t: number): string {
  if (t >= 51 && t <= 53) return `5${'mps'[t - 51]}`;
  if (t >= 41) return 'ESWNPFC'[t - 41];
  return `${t % 10}${'mps'[Math.floor(t / 10) - 1]}`;
}

/**
 * NAGAのレポートを読み、半荘の局（局・本場が同じもの）それぞれに解析結果を付ける。
 * rounds：その半荘の局。戻り値：付けた局の数と、レポートにあって合う局が無かった局の名前、打牌が牌譜と合わず付けなかった局の名前
 */
/** 取り込みの途中経過（画面の段階カード用）。load 読む → match 照合 → write 書き込む */
export type AttachStep = { stage: 'load' | 'match' | 'write'; msg: string; done?: number; total?: number };

export async function attachNagaToRounds(reportUrl: string, rounds: { id: string; kyoku: number; honba: number }[], onStep?: (s: AttachStep) => void) {
  const { loadAnalysis } = await import('./analysis');
  onStep?.({ stage: 'load', msg: `${hostOf(reportUrl)} から結果を読んでいます` });
  const { engine, summary } = await loadAnalysis(reportUrl);
  return attachSummaryToRounds(engine, summary, reportUrl, rounds, onStep);
}
const hostOf = (u: string) => { try { return new URL(u).host; } catch { return 'URL'; } };

/** 読み込んだ解析結果を、半荘の局（局・本場が同じもの）それぞれに付ける。reportUrl：結果の場所（ファイルから読んだときは無いので '' にする） */
/**
 * replaceSameType：同じ名前（タイプ）の解析が局にもうあれば、レポートが違っても置き換える
 * （jandemy の中で動かした Miai を解析し直したとき、同じモデルの解析を重ねないため）
 */
export async function attachSummaryToRounds(engine: string, sum: NagaSummary, reportUrl: string, rounds: { id: string; kyoku: number; honba: number }[], onStep?: (s: AttachStep) => void, replaceSameType = false) {
  const { supabase } = await import('./supabase');
  const rid = sum.reportId;
  onStep?.({ stage: 'match', msg: `${sum.types.join('・')} の結果：${sum.kyokus.length}局を半荘と照合しています` });
  let attached = 0;
  const unmatched: string[] = [];
  // 局・本場は同じでも、打牌が牌譜と合わない局（別の対局の解析）
  const misfit: string[] = [];
  const pairs: [NagaSummary['kyokus'][number], { id: string }][] = [];
  // 局の牌譜を読み、解析の打牌と照らし合わせる
  const { analysisFit } = await import('./analysisFit');
  const js = rounds.length ? await supabase.from('study_rounds').select('id, tenhou_json').in('id', rounds.map((x) => x.id)) : { data: [], error: null };
  if (js.error) throw js.error;
  const jsonOf = new Map((js.data ?? []).map((x) => [x.id as string, x.tenhou_json as unknown]));
  for (const k of sum.kyokus) {
    const r = rounds.find((x) => x.kyoku === k.kyoku && x.honba === k.honba) ?? (sum.kyokus.length === 1 && rounds.length === 1 ? rounds[0] : undefined);
    if (!r) { unmatched.push(kyokuName(k.kyoku, k.honba)); continue; }
    if (analysisFit(k, jsonOf.get(r.id)).ok === false) { misfit.push(kyokuName(k.kyoku, k.honba)); continue; }
    pairs.push([k, r]);
  }
  onStep?.({ stage: 'write', done: 0, total: pairs.length, msg: `${pairs.length}局が一致${unmatched.length ? `（合う局が無い：${unmatched.join('・')}）` : ''}${misfit.length ? `（牌譜と打牌が合わない：${misfit.join('・')}）` : ''}` });
  for (const [k, r] of pairs) {
    const naga = { reportId: rid!, types: sum.types, kyoku: k, fetchedAt: new Date().toISOString() };
    // 同じレポートを取り込み直したときは、前の分を置き換える
    const old = await supabase.from('study_ai_reviews').select('id, naga').eq('round_id', r.id).eq('engine', engine);
    if (old.error) throw old.error;
    const same = (old.data ?? []).find((x) => (x.naga as { reportId?: string } | null)?.reportId === rid)
      ?? (replaceSameType ? (old.data ?? []).find((x) => sameTypes((x.naga as { types?: string[] } | null)?.types, sum.types)) : undefined);
    const res = same
      ? await supabase.from('study_ai_reviews').update({ naga, report_url: reportUrl }).eq('id', same.id)
      : await supabase.from('study_ai_reviews').insert({ round_id: r.id, engine, report_url: reportUrl, note: '', naga });
    if (res.error) throw res.error;
    attached++;
    onStep?.({ stage: 'write', done: attached, total: pairs.length, msg: `${kyokuName(k.kyoku, k.honba)}に書き込みました` });
  }
  return { attached, unmatched, misfit, types: sum.types };
}
const sameTypes = (a: string[] | undefined, b: string[]) => !!a && a.length === b.length && a.every((t, i) => t === b[i]);
const kyokuName = (k: number, h: number) => `${['東', '南', '西', '北'][Math.floor(k / 4)]}${(k % 4) + 1}局${h ? `${h}本場` : ''}`;

/** チーの形：鳴いた牌が順子のいちばん下・真ん中・上のどれか */
function chiKind(pai: string, consumed: string[]) {
  const n = Number(pai[0]);
  const ns = consumed.map((c) => Number(c[0]));
  if (n < Math.min(...ns)) return 'chi_low';
  if (n > Math.max(...ns)) return 'chi_high';
  return 'chi_mid';
}

/** そのタイプの判断と実際が違うところ（打牌・立直・槓）。違うものの名前を返す */
export function decisionMisses(d: NagaDecision, ti: number): string[] {
  const out: string[] = [];
  if (d.pred[ti] != null && !agrees(d, ti)) out.push('打牌');
  const r = d.riichi[ti];
  if (r != null && (r >= 0.5) !== !!d.realRiichi) out.push('立直');
  const k = d.kan?.[ti];
  if (k && bestOf(k) !== (d.realKan ?? 'skip')) out.push('槓');
  return out;
}
export const callMiss = (c: NagaCall, ti: number) => { const b = bestOf(c.opts[ti]); return b != null && b !== c.real; };

/** 解析の結果（NAGAのタイプや極雀など）がいくつあるとき、1つにまとめる。タイプを並べ、無い局面のタイプは空にする */
export function mergeNaga<T extends { reportId: string; types: string[]; kyoku: NagaKyoku }>(list: T[]): T | null {
  if (list.length <= 1) return list[0] ?? null;
  const types = list.flatMap((x) => x.types);
  const n = types.length;
  const decisions = new Map<string, NagaDecision>();
  const calls = new Map<string, NagaCall>();
  let off = 0;
  const pad = <V>(arr: V[] | undefined, fill: V, o: number, len: number, into?: V[]) => {
    const out = into ?? Array.from({ length: n }, () => fill);
    for (let i = 0; i < len; i++) out[o + i] = arr?.[i] ?? fill;
    return out;
  };
  for (const x of list) {
    const len = x.types.length;
    for (const d of x.kyoku.decisions) {
      const key = `${d.seat}-${d.discardIndex}`;
      const cur = decisions.get(key);
      const base: NagaDecision = cur ?? { seat: d.seat, discardIndex: d.discardIndex, real: d.real, pred: [], realP: [], top: [], riichi: [], dist: [], kan: [] };
      base.pred = pad(d.pred, null, off, len, cur ? base.pred : undefined);
      base.realP = pad(d.realP, null, off, len, cur ? base.realP : undefined);
      base.top = pad(d.top, [], off, len, cur ? base.top : undefined);
      base.riichi = pad(d.riichi, null, off, len, cur ? base.riichi : undefined);
      base.dist = pad(d.dist, {}, off, len, cur ? base.dist : undefined);
      base.kan = pad(d.kan, null, off, len, cur ? base.kan : undefined);
      if (d.loss || base.loss) base.loss = pad(d.loss, null, off, len, cur ? base.loss : undefined);
      if (d.lossDist || base.lossDist) base.lossDist = pad(d.lossDist, null, off, len, cur ? base.lossDist : undefined);
      if (d.rawP || base.rawP) base.rawP = pad(d.rawP, null, off, len, cur ? base.rawP : undefined);
      if (d.bad || base.bad) base.bad = pad(d.bad, null, off, len, cur ? base.bad : undefined);
      if (d.miai || base.miai) base.miai = pad(d.miai, null, off, len, cur ? base.miai : undefined);
      if (d.kanMiai || base.kanMiai) base.kanMiai = pad(d.kanMiai, null, off, len, cur ? base.kanMiai : undefined);
      if (d.realRiichi) base.realRiichi = true;
      // 他家の聴牌率・危険度は1つだけ出す。NAGAの見積もりがあれば、pxr より先に使う
      if (d.others && (!base.others || (base.others[0]?.by && !d.others[0]?.by))) base.others = d.others;
      if (d.outlook && !base.outlook) base.outlook = d.outlook;
      if (d.realKan && d.realKan !== 'skip') base.realKan = d.realKan; else base.realKan ??= d.realKan;
      decisions.set(key, base);
    }
    for (const c of x.kyoku.calls ?? []) {
      const key = `${c.seat}-${c.from}-${c.discardIndex}`;
      const cur = calls.get(key);
      const base: NagaCall = cur ?? { ...c, opts: [] };
      base.opts = pad(c.opts, null, off, len, cur ? base.opts : undefined);
      if (c.loss || base.loss) base.loss = pad(c.loss, null, off, len, cur ? base.loss : undefined);
      if (c.bad || base.bad) base.bad = pad(c.bad, null, off, len, cur ? base.bad : undefined);
      if (c.real !== 'skip') base.real = c.real;
      calls.set(key, base);
    }
    off += len;
  }
  // 足りない分（後から足したタイプにしか無い局面）を埋める
  for (const d of decisions.values()) {
    for (let i = 0; i < n; i++) {
      d.pred[i] ??= null; d.realP[i] ??= null; d.top[i] ??= []; d.riichi[i] ??= null; d.dist![i] ??= {}; d.kan![i] ??= null;
      if (d.loss) d.loss[i] ??= null;
      if (d.lossDist) d.lossDist[i] ??= null;
      if (d.rawP) d.rawP[i] ??= null;
      if (d.bad) d.bad[i] ??= null;
      if (d.miai) d.miai[i] ??= null;
      if (d.kanMiai) d.kanMiai[i] ??= null;
    }
    if (!d.kan!.some(Boolean)) delete d.kan;
  }
  for (const c of calls.values()) for (let i = 0; i < n; i++) { c.opts[i] ??= null; if (c.loss) c.loss[i] ??= null; if (c.bad) c.bad[i] ??= null; }
  const first = list[0];
  const lossUnit = list.some((x) => x.kyoku.lossUnit) ? list.flatMap((x) => x.types.map((_, i) => x.kyoku.lossUnit?.[i] ?? null)) : undefined;
  const tally = list.some((x) => x.kyoku.tally) ? list.flatMap((x) => x.types.map((_, i) => x.kyoku.tally?.[i] ?? null)) : undefined;
  return { ...first, reportId: list.map((x) => x.reportId).join('+'), types, kyoku: { ...first.kyoku, lossUnit, tally, decisions: [...decisions.values()].sort((a, b) => a.discardIndex - b.discardIndex || a.seat - b.seat), calls: [...calls.values()] } };
}

/** 悪手とみなす、実際の選択をAIが選ぶ割合（これ未満なら悪手） */
export const BAD_P = 0.05;
/** Miai の悪手の線（サイトの説明と同じ1%） */
export const MIAI_BAD_P = 0.01;
/** Miai の解析か（「Miai C（ラス回避）」「Miai C（ラス回避）・jandemy」など、名前で見分ける） */
export const isMiaiType = (type: string | undefined) => /^miai/i.test(type ?? '');
/**
 * 前に取り込んだ Miai の解析（bad の印が無いもの）で、実際の打牌を選ぶ確率。
 * realP は立直なら「立直する確率×その牌を切る確率」、槓をしない局面なら「槓をしないなら」の割合なので、サイトの確率に戻す
 */
function miaiTileP(d: NagaDecision, ti: number): number {
  const p = d.realP[ti] ?? 1;
  const r = d.riichi[ti];
  if (d.realRiichi && r) return p / r;
  const k = d.kan?.[ti];
  return k && (d.realKan ?? 'skip') === 'skip' ? p * (k.skip ?? 1) : p;
}
/**
 * lossN・lossPt：損失の見積もりがあった判断の数と、予測損失の合計（平均予測損失のもと）。unit はその単位
 */
export type MatchStat = { type: string; n: number; match: number; bad: number; lossN?: number; lossPt?: number; unit?: string };
/** 打牌（立直・槓を含む）が悪手か。損失の見積もりがあれば損失悪手、Miai はサイトと同じ1%未満、ほかは実際の選択をAIが選ぶ割合が BAD_P 未満。type はタイプの名前 */
export function decisionBad(d: NagaDecision, ti: number, type: string): boolean {
  const l = d.loss?.[ti];
  if (l) return l.bad;
  if (isMiaiType(type)) {
    if (d.bad?.[ti] != null) return d.bad[ti]!;
    const r = d.riichi[ti];
    const k = d.kan?.[ti];
    return miaiTileP(d, ti) < MIAI_BAD_P
      || (!!d.realRiichi && r != null && r < MIAI_BAD_P)
      || (!!k && !!d.realKan && d.realKan !== 'skip' && (k[d.realKan] ?? 0) < MIAI_BAD_P);
  }
  const miss = decisionMisses(d, ti);
  if (!miss.length) return false;
  const r = d.riichi[ti];
  const k = d.kan?.[ti];
  const ps: number[] = [];
  if (miss.includes('打牌')) ps.push(d.realP[ti] ?? 0);
  if (miss.includes('立直') && r != null) ps.push(d.realRiichi ? r : 1 - r);
  if (miss.includes('槓') && k) ps.push(k[d.realKan ?? 'skip'] ?? 0);
  return Math.min(...ps) < BAD_P;
}
/** 鳴きの判断が悪手か（決め方は decisionBad と同じ） */
export function callBad(c: NagaCall, ti: number, type: string): boolean {
  const l = c.loss?.[ti];
  if (l) return l.bad;
  if (isMiaiType(type)) return c.bad?.[ti] ?? (callMiss(c, ti) && (c.opts[ti]?.[c.real] ?? 0) < MIAI_BAD_P);
  return callMiss(c, ti) && (c.opts[ti]?.[c.real] ?? 0) < BAD_P;
}
/** 打牌が悪手か（何切る問題・速報用）。打牌の牌がAIの1番手と違うものだけ */
export function discardBad(d: NagaDecision, ti: number, type: string): boolean {
  if (d.pred[ti] == null || agrees(d, ti)) return false;
  const l = d.loss?.[ti];
  if (l) return l.bad;
  if (d.realP[ti] == null) return false;
  return isMiaiType(type) ? miaiTileP(d, ti) < MIAI_BAD_P : d.realP[ti]! < BAD_P;
}
/**
 * タイプ（AI）ごとの一致率・悪手率のもと。打牌（立直・槓の判断を含む）と鳴きの判断を1つずつ数える。
 * Miai は、サイトと同じ数え方をした数（tally）があればそれを使う。
 * 一致＝AIのいちばん高い選択と同じ。悪手＝NAGAの損失の見積もりがあれば損失悪手、Miai は選ぶ確率が1%未満、ほかは違っていて、実際の選択をAIが選ぶ割合が BAD_P 未満。
 * 局ごとにタイプの並びが違ってもよい（名前でまとめる）
 */
export function matchStats(list: { types: string[]; kyoku: NagaKyoku }[], seat: number | 'all'): MatchStat[] {
  const by = new Map<string, MatchStat>();
  const at = (type: string) => { let s = by.get(type); if (!s) by.set(type, (s = { type, n: 0, match: 0, bad: 0 })); return s; };
  for (const x of list) {
    x.types.forEach((type, ti) => {
      const s = at(type);
      const t = x.kyoku.tally?.[ti];
      if (t) {
        if (seat === 'all' || t.seat === seat) { s.n += t.n; s.match += t.match; s.bad += t.bad; }
        return;
      }
      // 前に取り込んだ Miai の解析（tally が無い）は、選べる手が1つだけの判断（立直の後のツモ切り・鳴かないだけ）をここで除き、サイトの分母に近づける
      const old = isMiaiType(type);
      const riichiAt = new Map(old ? x.kyoku.decisions.filter((d) => d.realRiichi).map((d) => [d.seat, d.discardIndex]) : []);
      for (const d of x.kyoku.decisions) {
        if (seat !== 'all' && d.seat !== seat) continue;
        const r = d.riichi[ti];
        const k = d.kan?.[ti];
        if (d.pred[ti] == null && r == null && !k) continue;
        if (old && !k && d.discardIndex > (riichiAt.get(d.seat) ?? Infinity)) continue;
        s.n++;
        addLoss(s, d.loss?.[ti], x.kyoku.lossUnit?.[ti]);
        if (!decisionMisses(d, ti).length) s.match++;
        if (decisionBad(d, ti, type)) s.bad++;
      }
      for (const c of x.kyoku.calls ?? []) {
        if (seat !== 'all' && c.seat !== seat) continue;
        const o = c.opts[ti];
        if (!o || (old && Object.keys(o).length < 2)) continue;
        s.n++;
        addLoss(s, c.loss?.[ti], x.kyoku.lossUnit?.[ti]);
        if (!callMiss(c, ti)) s.match++;
        if (callBad(c, ti, type)) s.bad++;
      }
    });
  }
  return [...by.values()];
}

function addLoss(s: MatchStat, l: NagaLoss | null | undefined, unit: string | null | undefined) {
  if (!l) return;
  s.lossN = (s.lossN ?? 0) + 1;
  s.lossPt = Math.round(((s.lossPt ?? 0) + l.pt) * 100) / 100;
  if (unit) s.unit = unit;
}
