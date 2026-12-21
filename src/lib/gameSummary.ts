// 半荘の終わりの「対局のまとめ」：順位・ウマオカ込・和了／放銃などと、AI（タイプ）ごとの類似度・一致率・損失悪手率など。
// 数え方は NAGA のレポート画面（対局のまとめ）に合わせる：
//   一致率＝打牌の第一候補と同じだった割合（鳴きの判断は入れない）、類似度＝100 −（違った打牌での「実際の評価と第一候補の評価の差」の平均）×100、
//   どちらも立直後の打牌は数えない。損失悪手率・平均悪手確信度・予測損失は、損失の見積もりがある判断（打牌と鳴き）すべてが分母
import { parseTenhou, type TenhouJson } from '../core/tenhou';
import { agrees, isMiaiType, matchStats, type NagaDecision, type NagaKyoku } from './naga';

export type SeatGame = {
  horaCount: number; horaPoint: number;
  hojuCount: number; hojuPoint: number;
  riichi: number; huroKyoku: number; discards: number;
};
export type GameResult = {
  names: string[];
  /** 終わりの持ち点・順位（1〜4）・ウマオカ込（天鳳と同じ 25000点持ち30000点返し・ウマ 20-10。四人打ちだけ） */
  final: number[]; rank: number[]; umaoka: (number | null)[];
  seats: SeatGame[];
  /** 点数の推移：各局の始まりと、終わり */
  timeline: { label: string; scores: number[] }[];
  /** 南四局（またはそれより後）まで入っているか、だれかが飛んだか */
  finished: boolean;
};

const shortRound = (kyoku: number, honba: number) => `${'東南西北'[Math.floor(kyoku / 4)] ?? ''}${(kyoku % 4) + 1}${honba ? `-${honba}` : ''}`;

/** 半荘の局（天鳳形式の1局ずつ、局の順）から、順位と家ごとの和了・放銃などを出す */
export function gameResult(jsons: TenhouJson[]): GameResult | null {
  const logs = jsons.flatMap((j) => { try { return [parseTenhou(JSON.stringify(j))]; } catch { return []; } })
    .sort((a, b) => a.setup.kyoku - b.setup.kyoku || a.setup.honba - b.setup.honba);
  if (!logs.length) return null;
  const seats: SeatGame[] = [0, 1, 2, 3].map(() => ({ horaCount: 0, horaPoint: 0, hojuCount: 0, hojuPoint: 0, riichi: 0, huroKyoku: 0, discards: 0 }));
  const timeline: GameResult['timeline'] = [];
  let final: number[] = [];
  logs.forEach((log, li) => {
    const { setup, result } = log;
    timeline.push({ label: shortRound(setup.kyoku, setup.honba), scores: [...setup.scores] });
    const raw = result.raw as unknown[];
    const deltas = [0, 0, 0, 0];
    const winners: { w: number; from: number }[] = [];
    if (result.kind === 'agari') {
      for (let i = 1; i + 1 < raw.length; i += 2) {
        const d = raw[i] as number[]; const info = raw[i + 1] as number[];
        if (!Array.isArray(d) || !Array.isArray(info)) continue;
        d.forEach((v, s) => { deltas[s] += v ?? 0; });
        const w = info[0], from = info[1];
        winners.push({ w, from });
        seats[w].horaCount++; seats[w].horaPoint += d[w] ?? 0;
        if (from !== w) { seats[from].hojuCount++; seats[from].hojuPoint += -(d[from] ?? 0); }
      }
    } else {
      ((raw[1] as number[]) ?? []).forEach((v, s) => { deltas[s] += v ?? 0; });
    }
    let sticks = 0;
    log.seats.forEach((sl, s) => {
      const ds = sl.discard.filter((d) => d.kind === 'discard');
      seats[s].discards += ds.length;
      if (sl.take.some((t) => t.kind !== 'draw')) seats[s].huroKyoku++;
      const ri = sl.discard.findIndex((d) => d.kind === 'discard' && d.riichi);
      if (ri < 0) return;
      // 立直宣言牌でロンされたら不成立（供託も出さない）
      const ronOnDeclare = winners.some((x) => x.from === s && x.w !== s) && ri === sl.discard.length - 1;
      if (ronOnDeclare) return;
      seats[s].riichi++;
      sticks++;
      deltas[s] -= 1000;
    });
    const after = setup.scores.map((p, s) => p + deltas[s]);
    if (li === logs.length - 1) {
      // 終わりの局が流局なら、残った供託はトップが持っていく（天鳳と同じ）
      if (result.kind !== 'agari') {
        const top = order(after)[0];
        after[top] += (setup.kyotaku + sticks) * 1000;
      }
      final = after;
    }
  });
  const ranked = order(final);
  const rank = [0, 0, 0, 0];
  ranked.forEach((s, i) => { rank[s] = i + 1; });
  const four = logs[0].meta.names.filter((n) => n && n.trim()).length === 4 && final.reduce((a, b) => a + b, 0) === 100000;
  const UMA = [40, 10, -10, -20];
  const umaoka = final.map((p, s) => (four ? Math.round(((p - 30000) / 1000 + UMA[rank[s] - 1]) * 10) / 10 : null));
  timeline.push({ label: '終局', scores: final });
  const last = logs[logs.length - 1].setup.kyoku;
  return { names: [...logs[0].meta.names], final, rank, umaoka, seats, timeline, finished: last >= 7 || final.some((p) => p < 0) };
}
/** 持ち点の高い順（同点は起家に近い方が上） */
const order = (scores: number[]) => [0, 1, 2, 3].sort((a, b) => scores[b] - scores[a] || a - b);

/** AI（タイプ）ごとの、1人分のまとめ。損失の見積もりの無いタイプ（前の版で取り込んだものなど）の損失の値は null */
export type AiSummary = {
  type: string;
  /** 数えた打牌の判断の数 */
  n: number;
  accuracy: number | null;
  similarity: number | null;
  /** 素の推奨度で測った類似度（取り込みが古く、値が無いときは null） */
  similarityRaw: number | null;
  /** 打牌推奨度悪手率（素の推奨度 5% 未満の打牌の割合）。Miai はサイトの悪手率（すべての判断のうち、選ぶ確率が1%未満のもの） */
  recBadRate: number | null;
  lossBadRate: number | null;
  meanBadConf: number | null;
  /** 判断1回あたりの予測損失と、その合計 */
  lossPerDecision: number | null;
  totalLoss: number | null;
  unit: string | null;
};

const kind = (p: string) => p.replace(/r$/, '');
/** 推奨打牌の評価（dist が無ければ候補から） */
const predP = (d: NagaDecision, ti: number) => {
  const p = kind(d.pred[ti]!);
  return d.dist?.[ti]?.[p] ?? d.top[ti]?.find((c) => kind(c.tile) === p)?.p ?? 0;
};

/** 局ごとの解析（types と kyoku）から、その家の AI ごとのまとめを出す。局ごとにタイプの並びが違ってもよい（名前でまとめる） */
export function aiSummary(list: { types: string[]; kyoku: NagaKyoku }[], seat: number): AiSummary[] {
  type Acc = { n: number; miss: number; gap: number; rawGap: number; rawOk: boolean; recBad: number; evalN: number; evalBad: number; conf: number; confOk: boolean; loss: number; unit: string | null; hasEval: boolean };
  const by = new Map<string, Acc>();
  for (const x of list) {
    // 立直した打牌より後の打牌（立直後のツモ切り）は数えない
    const riichiAt = Math.min(...x.kyoku.decisions.filter((d) => d.seat === seat && d.realRiichi).map((d) => d.discardIndex), Infinity);
    x.types.forEach((type, ti) => {
      let a = by.get(type);
      if (!a) by.set(type, (a = { n: 0, miss: 0, gap: 0, rawGap: 0, rawOk: true, recBad: 0, evalN: 0, evalBad: 0, conf: 0, confOk: true, loss: 0, unit: null, hasEval: false }));
      const unit = x.kyoku.lossUnit?.[ti] ?? null;
      const addEval = (l: { pt: number; bad: boolean; conf?: number } | null | undefined) => {
        if (!l) return;
        a!.hasEval = true; a!.evalN++;
        if (l.bad) a!.evalBad++;
        if (l.conf == null) a!.confOk = false; else a!.conf += l.conf;
        a!.loss += l.pt;
        if (unit) a!.unit = unit;
      };
      for (const d of x.kyoku.decisions) {
        if (d.seat !== seat || d.discardIndex > riichiAt) continue;
        addEval(d.loss?.[ti]);
        if (d.pred[ti] == null) continue;
        a.n++;
        if (agrees(d, ti)) continue;
        a.miss++;
        const real = d.realP[ti] ?? 0;
        a.gap += Math.abs(real - predP(d, ti));
        // 素の推奨度：損失の見積もりがあるタイプは取り込んだときの素の値、無いタイプは推奨度そのもの
        const raw = d.loss?.[ti] ? d.rawP?.[ti] : [real, predP(d, ti)] as [number, number];
        if (!raw) { a.rawOk = false; continue; }
        a.rawGap += Math.abs(raw[0] - raw[1]);
        if (raw[0] < 0.05) a.recBad++;
      }
      for (const c of x.kyoku.calls ?? []) if (c.seat === seat) addEval(c.loss?.[ti]);
    });
  }
  const r1 = (v: number) => Math.round(v * 10) / 10;
  const miaiBad = (type: string) => { const s = matchStats(list, seat).find((x) => x.type === type); return s?.n ? r1((s.bad / s.n) * 100) : null; };
  return [...by].map(([type, a]) => {
    const rate = (num: number) => (a.n ? r1((num / a.n) * 100) : null);
    const ev = a.hasEval && a.evalN > 0;
    return {
      type, n: a.n,
      accuracy: rate(a.n - a.miss),
      similarity: rate(a.n - a.gap),
      similarityRaw: a.rawOk ? rate(a.n - a.rawGap) : null,
      recBadRate: isMiaiType(type) ? miaiBad(type) : a.rawOk ? rate(a.recBad) : null,
      lossBadRate: ev ? r1((a.evalBad / a.evalN) * 100) : null,
      meanBadConf: ev && a.confOk ? r1((a.conf / a.evalN) * 100) : null,
      lossPerDecision: ev ? Math.round((a.loss / a.evalN) * 100) / 100 : null,
      totalLoss: ev ? r1(a.loss) : null,
      unit: ev ? a.unit : null,
    };
  });
}

/** その家の判断が1つでもある AI のタイプ（局の解析のどれかで） */
export function analyzedSeats(list: { types: string[]; kyoku: NagaKyoku }[], type: string): number[] {
  const out = new Set<number>();
  for (const x of list) {
    const ti = x.types.indexOf(type);
    if (ti < 0) continue;
    for (const d of x.kyoku.decisions) if (d.pred[ti] != null) out.add(d.seat);
  }
  return [...out].sort();
}
