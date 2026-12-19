import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { miai, toEpsilon } from './epsilonFixture';
import { driveFileId, epsilonSource, payText } from '../src/lib/epsilon';
import { agariScore, FU_STEPS, HAN_STEPS } from '../src/core/score';
import { pointsOf } from '../src/lib/playerStats';
import { checkEpsilon, epsilonAction, epsilonShare, epsilonTenhou, extractEpsilon, readEpsilonBytes, type EpsilonDoc } from '../src/lib/epsilon';
import { extractMiai, miaiTenhou } from '../src/lib/miai';
import { callMiss, decisionMisses, type NagaKyoku } from '../src/lib/naga';
import { parseTenhou } from '../src/core/tenhou';
import { replayFrames } from '../src/core/replay';
import { GET, isPrivate } from '../api/epsilon';

const doc = toEpsilon(miai);

describe('epsilonの解析結果の読み取り', () => {
  it('共有リンクからサーバーと id を取り出す', () => {
    expect(epsilonShare('http://192.168.1.2:8080/?share=01234567-89ab-cdef-0123-456789abcdef')).toEqual({ origin: 'http://192.168.1.2:8080', id: '01234567-89ab-cdef-0123-456789abcdef' });
    expect(epsilonShare('https://example.com/?lang=ja&share=01234567-89AB-cdef-0123-456789abcdef')?.id).toBe('01234567-89ab-cdef-0123-456789abcdef');
    expect(epsilonShare('https://example.com/?share=abc')).toBeNull();
    expect(epsilonShare('https://example.com/x/?share=01234567-89ab-cdef-0123-456789abcdef')).toBeNull();
    expect(epsilonShare('https://riichi.miai.moe/r/85ad1412bfe0184d36b3')).toBeNull();
  });
  it('行動 ID を手にする（epsilon の protocol/result.ts と同じ割り当て）', () => {
    expect(epsilonAction(0)).toEqual({ type: 'DAHAI', tile: '1m', tsumogiri: false });
    expect(epsilonAction(34 + 33)).toEqual({ type: 'DAHAI', tile: 'C', tsumogiri: true });
    expect(epsilonAction(69)).toEqual({ type: 'DAHAI', tile: '5pr', tsumogiri: false });
    expect(epsilonAction(73)).toEqual({ type: 'DAHAI', tile: '5sr', tsumogiri: true });
    expect(epsilonAction(294 + 27)).toEqual({ type: 'RIICHI_DAHAI', tile: 'E', tsumogiri: false });
    expect(epsilonAction(100).type).toBe('CHI');
    expect(epsilonAction(191).type).toBe('PON');
    expect(epsilonAction(226).type).toBe('ANKAN');
    expect(epsilonAction(293).type).toBe('KAKAN');
    expect(epsilonAction(368).type).toBe('TSUMO_AGARI');
    expect(epsilonAction(370).type).toBe('PASS');
  });
  it('局面の差分から作った牌譜が、元の牌譜（Miai）と同じになる。どの局も最後まで再生できる', () => {
    const got = epsilonTenhou(doc);
    const want = miaiTenhou(miai.review);
    expect(got.name).toEqual(want.name);
    expect(got.rule).toEqual(want.rule);
    expect(got.log).toHaveLength(want.log.length);
    got.log.forEach((round, i) => {
      const w = want.log[i];
      // 配牌は epsilon が並べ替えて持つので、並べて比べる
      for (let s = 0; s < 4; s++) expect([...(round[4 + s * 3] as number[])].sort()).toEqual([...(w[4 + s * 3] as number[])].sort());
      for (const x of [0, 1, 2, 3, ...[0, 1, 2, 3].flatMap((s) => [5 + s * 3, 6 + s * 3])]) expect(round[x]).toEqual(w[x]);
      // 結果：和了の点の移動と、誰が誰から和了ったか
      const [rk, rd, ri] = round[16] as [string, number[], number[]];
      const [wk, wd, wi] = w[16] as [string, number[], number[]];
      expect([rk, rd, ri.slice(0, 3)]).toEqual([wk, wd, wi.slice(0, 3)]);
      const frames = replayFrames(parseTenhou(JSON.stringify(got), i));
      expect(frames.at(-1)!.end).toBeTruthy();
    });
  });
  it('判断が、Miaiと同じ局面に付き、実際の選択と評価も同じ', () => {
    const e = extractEpsilon(doc);
    const m = extractMiai(miai);
    expect(e.reportId).toBe('epsilon:01234567-89ab-cdef-0123-456789abcdef');
    expect(e.types).toEqual(['Epsilon-Prism-v2']);
    expect(e.kyokus.map((k) => [k.kyoku, k.honba])).toEqual(m.kyokus.map((k) => [k.kyoku, k.honba]));
    const key = (k: NagaKyoku) => ({
      d: k.decisions.map((d) => ({ seat: d.seat, i: d.discardIndex, real: d.real, rr: d.realRiichi, rk: d.realKan, ok: decisionMisses(d, 0).length === 0 })),
      c: k.calls!.map((c) => ({ seat: c.seat, from: c.from, i: c.discardIndex, tile: c.tile, real: c.real, opts: c.opts, ok: !callMiss(c, 0) })),
    });
    e.kyokus.forEach((k, i) => expect(key(k)).toEqual(key(m.kyokus[i])));
    // 打牌の評価（実際に切った牌の確率）も同じ
    const realP = (s: typeof e) => s.kyokus.flatMap((k) => k.decisions.map((d) => d.realP[0]));
    expect(realP(e)).toEqual(realP(m));
  });
  it('価値を推定するモデル（候補の値が損失）でも、確率に直して同じ評価になる', () => {
    const a = extractEpsilon(doc);
    const b = extractEpsilon(toEpsilon(miai, 0.1));
    const close = (x: unknown, y: unknown) => JSON.stringify(x, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)) === JSON.stringify(y, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v));
    a.kyokus.forEach((k, i) => {
      expect(b.kyokus[i].decisions.map((d) => [d.real, d.pred[0]])).toEqual(k.decisions.map((d) => [d.real, d.pred[0]]));
      expect(close(b.kyokus[i].calls!.map((c) => c.opts), k.calls!.map((c) => c.opts))).toBe(true);
    });
  });
  it('暗槓の判断は、その後の打牌の判断に付く。チーの形は鳴いた牌の位置で決まる', () => {
    const P = (hand: string[]) => ({ score: 25000, riichi: false, hand, draw: null, river: [], melds: [], nuki: 0 });
    const start = { players: [P(['1m', '1m', '1m', '2m', '3m', '4m', '5p', '6p', '7p', '1s', '2s', '9s', 'E']), P(['3m', '5m', '1p', '1p', '2p', '3p', '5s', '6s', '7s', 'S', 'S', 'W', 'N']), P(Array(13).fill('9p')), P(Array(13).fill('9s'))], dora: ['3p'], honba: 0, kyotaku: 0, remaining: 70, activeSeat: 0 };
    const d: EpsilonDoc = {
      format: 7, resultId: '11111111-2222-3333-4444-555555555555', model: { displayName: 'Nano' }, record: { names: ['a', 'b', 'c', 'd'] },
      rounds: [{
        roundIndex: 0, honba: 0, dealer: 0, firstEvent: 1, start: start as never,
        steps: [
          { event: 'start_kyoku' },
          { event: 'tsumo', actor: 0, delta: { players: [{ seat: 0, draw: '1m' }], remaining: 69 } },
          // 暗槓する（暗槓 0.7・打牌 0.3）
          { seat: 0, candidates: [[226, 0.7, ['1m', '1m', '1m', '1m']], [33, 0.2], [26, 0.1]], chosen: 0 },
          { event: 'ankan', actor: 0, delta: { players: [{ seat: 0, hand: [0, 3], draw: null, melds: [0, 0, { type: 'ANKAN', tiles: ['1m', '1m', '1m', '1m'], from: -1, calledIndex: -1, addedIndex: -1 }] }] } },
          { event: 'dora', delta: { dora: [1, 0, '7s'] } },
          { event: 'tsumo', actor: 0, delta: { players: [{ seat: 0, draw: '4m' }], remaining: 68 } },
          { seat: 0, candidates: [[37, 0.6], [26, 0.3], [33, 0.1]], chosen: 0 },
          { event: 'dahai', actor: 0, delta: { players: [{ seat: 0, draw: null, river: [0, 0, { tile: '4m', tsumogiri: true }] }] } },
          // 上家の4萬を、3萬・5萬でチー（嵌張）できるのに見送る
          { seat: 1, candidates: [[370, 0.55], [110, 0.45, ['3m', '4m', '5m']]], chosen: 0 },
          { event: 'tsumo', actor: 1, delta: { players: [{ seat: 1, draw: 'N' }], remaining: 67 } },
          { event: 'ryukyoku', delta: { players: [{ seat: 0, score: 26500 }, { seat: 1, score: 23500 }] } },
          { event: 'end_kyoku' },
        ],
      }] as never,
    };
    const s = extractEpsilon(d);
    expect(s.types).toEqual(['Epsilon Nano']);
    const k = s.kyokus[0];
    expect(k.decisions).toHaveLength(1);
    expect(k.decisions[0]).toMatchObject({ seat: 0, discardIndex: 0, real: '4m', pred: ['4m'], realP: [0.6], kan: [{ skip: 0.3, ankan: 0.7 }], realKan: 'ankan', realRiichi: false, riichi: [null] });
    expect(k.calls).toEqual([{ seat: 1, from: 0, discardIndex: 0, tile: '4m', opts: [{ skip: 0.55, chi_mid: 0.45 }], real: 'skip' }]);
    // 山を残した流局は途中流局
    const j = epsilonTenhou(d);
    expect(j.log[0][16]).toEqual(['途中流局', [1500, -1500, 0, 0]]);
  });
  it('v760 の版（format 6）：判断が局面の差分を持っていても、確率（probabilities）が書いてあっても読む', () => {
    const d6 = JSON.parse(JSON.stringify(doc)) as EpsilonDoc & { rounds: { steps: Record<string, unknown>[] }[] };
    d6.format = 6;
    // 判断の直後のツモの差分を、判断の側へ移す（局面の変わり方は同じ）
    for (const r of d6.rounds) {
      r.steps.forEach((st, i) => {
        const nx = r.steps[i + 1];
        if ('seat' in st && nx && nx.event === 'tsumo' && nx.delta) { st.delta = nx.delta; delete nx.delta; }
      });
    }
    // 価値の無いモデルの候補に、表示の確率を別に書く（値と同じ）
    for (const r of d6.rounds) for (const st of r.steps) if ('seat' in st) st.probabilities = (st.candidates as number[][]).map((c) => c[1]);
    expect(epsilonTenhou(d6).log).toEqual(epsilonTenhou(doc).log);
    expect(extractEpsilon(d6).kyokus).toEqual(extractEpsilon(doc).kyokus);
  });
  it('本物の結果ファイル（v760・format 6、天鳳の半荘13局、4人とも解析。名前は伏せてある）を読む', async () => {
    const real = await readEpsilonBytes(new Uint8Array(readFileSync(new URL('./epsilon-review.json.gz', import.meta.url))));
    expect(real.format).toBe(6);
    const j = epsilonTenhou(real);
    expect(j.log).toHaveLength(13);
    j.log.forEach((_, i) => expect(replayFrames(parseTenhou(JSON.stringify(j), i)).at(-1)!.end).toBeTruthy());
    // 最後の持ち点が、記録の最終の持ち点と合う
    const last = j.log[12];
    const res = last[16] as [string, number[]];
    expect((last[1] as number[]).map((x, i) => x + res[1][i])).toEqual(real.record.finalScores);
    const s = extractEpsilon(real);
    expect(s.types).toEqual(['Epsilon-Prism']);
    // 東家：epsilonの画面では194判断・一致67.0%（立直・槓の判断の数え方が少し違うので、近いことを見る）
    let n = 0; let m = 0;
    for (const k of s.kyokus) {
      for (const d of k.decisions) if (d.seat === 0) { n++; if (!decisionMisses(d, 0).length) m++; }
      for (const c of k.calls!) if (c.seat === 0) { n++; if (!callMiss(c, 0)) m++; }
    }
    expect(n).toBeGreaterThanOrEqual(194);
    expect(n).toBeLessThan(200);
    expect(Math.abs(m / n - 0.67)).toBeLessThan(0.02);
  });
  it('ツモ和了の点数を、天鳳の書き方（子-親、親なら∀）にする。どの翻・符でも点数の計算と同じ', () => {
    expect(payText(11700, true, true)).toBe('3900点∀');
    expect(payText(8000, true, false)).toBe('2000-4000点');
    expect(payText(2700, true, false)).toBe('700-1300点');
    expect(payText(11600, false, true)).toBe('11600点');
    expect(payText(96000, true, true)).toBe('32000点∀'); // 2倍役満
    for (const han of HAN_STEPS) for (const fu of FU_STEPS) for (const winner of [0, 1]) for (const from of [winner, 2]) {
      const s = agariScore({ han, fu, winner, from, dealer: 0, honba: 0, kyotaku: 0 });
      expect(s.points.endsWith(payText(s.total, winner === from, winner === 0))).toBe(true);
    }
  });
  it('本物の結果ファイル：点数の書き方が、牌譜の点の動き（本場を除く）と合う', async () => {
    const real = await readEpsilonBytes(new Uint8Array(readFileSync(new URL('./epsilon-review.json.gz', import.meta.url))));
    let tsumo = 0;
    for (const round of epsilonTenhou(real).log) {
      const [kyoku, honba] = round[0] as number[];
      const [kind, deltas, info] = round[16] as [string, number[], [number, number, number, string]];
      if (kind !== '和了') continue;
      const [w, from, , text] = info;
      const paid = deltas.reduce((a, d, s) => a + (s !== w && d < 0 ? -d : 0), 0) - 300 * honba;
      expect(pointsOf(text, 4)).toBe(paid);
      if (w !== from) continue;
      tsumo++;
      expect(text).toMatch(w === kyoku % 4 ? /\d点∀$/ : /\d+-\d+点$/);
    }
    expect(tsumo).toBeGreaterThan(0);
  });
  it('結果のファイル（gzip でも、展開した JSON でも）を読む。形が違えば分かるように断る', async () => {
    const raw = new TextEncoder().encode(JSON.stringify(doc));
    expect((await readEpsilonBytes(new Uint8Array(gzipSync(raw)))).resultId).toBe(doc.resultId);
    expect((await readEpsilonBytes(raw)).rounds).toHaveLength(10);
    await expect(readEpsilonBytes(new TextEncoder().encode('{"a":1}'))).rejects.toThrow('epsilonの解析結果の形ではありません');
    expect(() => checkEpsilon({ ...doc, format: 5 })).toThrow('形式 5');
    expect(() => checkEpsilon({ ...doc, record: { names: ['a', 'b', 'c'] } })).toThrow('4人打ち');
  });
  it('中継は、自分のPC・家のネットワークの中のアドレスを断る', () => {
    for (const a of ['127.0.0.1', '10.1.2.3', '192.168.1.2', '172.16.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.0.1']) expect(isPrivate(a)).toBe(true);
    for (const a of ['8.8.8.8', '172.32.0.1', '2001:4860:4860::8888']) expect(isPrivate(a)).toBe(false);
  });
});

describe('Googleドライブに置いた結果ファイル', () => {
  afterEach(() => vi.unstubAllGlobals());
  const ID = '1e4Zcd11IYpDwXdF6OOfgdRoIwNrmuVTl';
  it('ドライブのリンクから、ファイルの id を取り出す', () => {
    expect(driveFileId(`https://drive.google.com/file/d/${ID}/view?usp=drivesdk`)).toBe(ID);
    expect(driveFileId(`https://drive.google.com/file/d/${ID}/view`)).toBe(ID);
    expect(driveFileId(`https://drive.google.com/open?id=${ID}`)).toBe(ID);
    expect(driveFileId(`https://drive.google.com/uc?id=${ID}&export=download`)).toBe(ID);
    expect(driveFileId(`https://drive.google.com/drive/folders/${ID}`)).toBeNull();
    expect(driveFileId(`https://example.com/file/d/${ID}/view`)).toBeNull();
    expect(epsilonSource(`https://drive.google.com/file/d/${ID}/view`)).toEqual({ kind: 'drive', id: ID });
  });
  const call = (id: string) => GET(new Request(`http://x/api/epsilon?drive=${id}`));
  it('共有されたファイル（gzip のまま）を読んで返す', async () => {
    const raw = readFileSync(new URL('./epsilon-review.json.gz', import.meta.url));
    const fetchMock = vi.fn(async (_url: string) => new Response(raw, { status: 200, headers: { 'content-type': 'application/octet-stream' } }));
    vi.stubGlobal('fetch', fetchMock);
    const r = await call(ID);
    expect(r.status).toBe(200);
    expect(String(fetchMock.mock.calls[0][0])).toContain(`id=${ID}`);
    const doc = JSON.parse(gunzipSync(new Uint8Array(await r.arrayBuffer())).toString());
    expect(doc.rounds).toHaveLength(13);
  });
  it('共有されていない（ログインの画面へ転送・HTMLが返る）なら、共有の仕方を案内する', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { location: 'https://accounts.google.com/ServiceLogin?continue=x' } })));
    let r = await call(ID);
    expect(r.status).toBe(403);
    expect((await r.json()).error).toContain('リンクを知っている全員');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>sign in</html>', { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } })));
    r = await call(ID);
    expect(r.status).toBe(403);
  });
  it('epsilonの結果でないファイルは断る。id の形が違えば読みに行かない', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(gzipSync('{"logId":"x","entries":[]}'), { status: 200 })));
    const r = await call(ID);
    expect(r.status).toBe(502);
    expect((await r.json()).error).toContain('epsilonの結果のファイルではありません');
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect((await call('../x')).status).toBe(400);
    expect(f).not.toHaveBeenCalled();
  });
});
