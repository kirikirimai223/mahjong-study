// 終局図の写真を、Claude のアプリ（claude.ai）で読み取ってもらうための指示と、その返事の読み込み。
// API（api/board-photo）を使わずに済むので、料金がかからない（Claude のプランの範囲内）。
// 読み取りのルールは api/board-photo.ts の PROMPT と同じ内容にしておく
import { POSITIONS, tileOf, type PhotoRead, type ReadMeld, type ReadSeat } from './photoBoard';

export const CHAT_PROMPT = `添付した写真は、4人打ちのリーチ麻雀の卓を、局が終わったときに真上から撮ったものです。
写っている牌をすべて読み取り、下の形のJSONだけを、1つのコードブロックで返してください（説明の文は要りません）。

## 牌の書き方
1m〜9m＝萬子、1p〜9p＝筒子、1s〜9s＝索子、0m/0p/0s＝赤五（赤く印刷された五）
1z=東 2z=南 3z=西 4z=北 5z=白（何も描いていない牌） 6z=發 7z=中
1sはふつう鳥の絵です。普通の色の五は 5m/5p/5s。はっきり赤い五だけ 0m/0p/0s にしてください。

## 席
"bottom"＝写真の手前（下の辺）の人、"right"＝右の辺、"top"＝奥（上の辺）、"left"＝左の辺。
それぞれの家の牌は、必ず「その人が卓の中央を向いて座ったときの見え方」で並べてください（カメラから見た向きではありません）。

## 家ごとに
- river：その人の河（手牌と卓の中央の間）を、捨てた順に。卓の中央に近い段が1段目、段の中はその人から見て左から右。ふつう1段6枚、最後の段は長くてもよい。
  横向き（90度回した）の牌は sideways: true（立直の宣言牌）。河の最後で列から少しずれて置かれた牌も河に含めます。
- hand：手牌が表を向いていれば、その人から見て左から右。手牌の横に離して置いた和了牌も含めます。伏せてある・見えないときは hand: [] と handVisible: false。
- melds：鳴いた牌（チー・ポン・カン）。ふつうその人の右手側の卓の端に置かれます（手前の人は右下、右の人は右上、奥の人は左上、左の人は左下）。
  置いた順（卓の角・端に近いものが1つ目）に、牌はその人から見て左から右。sideways＝横向きの牌の位置（0から）、無ければ -1。
  kind：chi（順子3枚）、pon（同じ牌3枚）、kan_open（同じ牌4枚で1枚が横向き、または横向きの牌の上にもう1枚重ねたもの。4枚として数える）、
  ankan（同じ牌4枚で両端が伏せてある。見えている牌から4枚とも同じ牌として書く）。
- 山（伏せた牌の列。背中に色がついていることが多い）を、手牌や河と間違えないでください。

## ドラ
doraIndicators：王牌でめくられている牌（ドラ表示牌）。uraIndicators：裏ドラ表示牌もめくられていればそれ、無ければ []。
notes：自信のない所を日本語で短く（例：「奥の家の河3段目の2枚目は5sか6sか不明」）。無ければ ""。

## 返す形
\`\`\`json
{
  "seats": {
    "bottom": { "river": [{ "tile": "1z", "sideways": false }], "hand": ["1m", "2m"], "handVisible": true, "melds": [{ "kind": "pon", "tiles": ["5p", "5p", "5p"], "sideways": 0 }] },
    "right": { "river": [], "hand": [], "handVisible": false, "melds": [] },
    "top": { "river": [], "hand": [], "handVisible": false, "melds": [] },
    "left": { "river": [], "hand": [], "handVisible": false, "melds": [] }
  },
  "doraIndicators": ["8p"],
  "uraIndicators": [],
  "notes": ""
}
\`\`\``;

/** Claude の返事（説明やコードブロックが混ざっていてもよい）から、読み取り結果を取り出す */
export function parsePastedRead(text: string): PhotoRead {
  const t = text.trim();
  if (!t) throw new Error('読み取り結果を貼ってください');
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(t);
  const body = fenced ? fenced[1] : t;
  const a = body.indexOf('{'); const z = body.lastIndexOf('}');
  if (a < 0 || z <= a) throw new Error('読み取り結果（{ から始まるJSON）が見つかりません。Claude の返事をまるごと貼ってください');
  let raw: unknown;
  try { raw = JSON.parse(body.slice(a, z + 1)); } catch {
    throw new Error('読み取り結果の形が崩れています。Claude の返事の、コードブロックの中をまるごと貼ってください');
  }
  const o = raw as Record<string, unknown>;
  const seatsRaw = (o.seats ?? o) as Record<string, unknown>;
  if (!POSITIONS.some((p) => seatsRaw[p])) throw new Error('読み取り結果に席（bottom・right・top・left）がありません');
  const bad: string[] = [];
  const tiles = (v: unknown, where: string): string[] => (Array.isArray(v) ? v : []).map(String).filter((c) => {
    if (tileOf(c) !== null) return true;
    bad.push(`${where}の「${c}」`); return false;
  });
  const seat = (v: unknown, p: string): ReadSeat => {
    const s = (v ?? {}) as Record<string, unknown>;
    const river = (Array.isArray(s.river) ? s.river : []).flatMap((x): ReadSeat['river'] => {
      const r = (typeof x === 'string' ? { tile: x, sideways: false } : x) as { tile?: unknown; sideways?: unknown };
      const c = String(r.tile ?? '');
      if (tileOf(c) === null) { bad.push(`${p}の河の「${c}」`); return []; }
      return [{ tile: c, sideways: r.sideways === true }];
    });
    const hand = tiles(s.hand, `${p}の手牌`);
    const melds = (Array.isArray(s.melds) ? s.melds : []).map((x): ReadMeld => {
      const m = (x ?? {}) as Record<string, unknown>;
      const kind = (['chi', 'pon', 'kan_open', 'ankan'] as const).find((k) => k === m.kind) ?? 'pon';
      return { kind, tiles: tiles(m.tiles, `${p}の副露`), sideways: typeof m.sideways === 'number' ? m.sideways : -1 };
    });
    return { river, hand, handVisible: s.handVisible === false ? false : hand.length > 0, melds };
  };
  const seats = Object.fromEntries(POSITIONS.map((p) => [p, seat(seatsRaw[p], p)])) as PhotoRead['seats'];
  const notes = [typeof o.notes === 'string' ? o.notes : '', bad.length ? `読めない牌を除きました：${bad.slice(0, 5).join('、')}${bad.length > 5 ? ' ほか' : ''}` : '']
    .filter(Boolean).join(' / ');
  return { seats, doraIndicators: tiles(o.doraIndicators, 'ドラ表示牌'), uraIndicators: tiles(o.uraIndicators, '裏ドラ表示牌'), notes };
}
