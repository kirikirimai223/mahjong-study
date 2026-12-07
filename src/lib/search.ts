// まとめて探す（勉強会・局・プレイヤー・コメント・操作）。絞り込みは純粋な関数
export type Kind = 'session' | 'round' | 'player' | 'comment' | 'action';
export type SearchItem = { kind: Kind; key: string; mark: string; title: string; sub: string; href: string; hay: string; tone?: 'neg' | 'accent' | 'sub' };

export const KIND_LABEL: Record<Kind, string> = { session: '勉強会', round: '局', player: 'プレイヤー', comment: 'コメント', action: '操作' };
export const KIND_ORDER: Kind[] = ['session', 'round', 'player', 'comment', 'action'];

/** 全角英数・カタカナ/ひらがなの違いをならして比べる */
export function norm(s: string) {
  return s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/**
 * 空白で区切った語がすべて含まれるものを、種類ごとに返す（種類の中は元の順。q が空なら各種類の先頭 limit 件）
 */
export function searchItems(items: SearchItem[], q: string, kind: Kind | 'all', limit = 6) {
  const words = norm(q).split(/\s+/).filter(Boolean);
  const hit = items.filter((it) => (kind === 'all' || it.kind === kind) && words.every((w) => norm(it.hay).includes(w)));
  const max = kind === 'all' ? limit : limit * 5;
  return KIND_ORDER.map((k) => ({ kind: k, label: KIND_LABEL[k], items: hit.filter((it) => it.kind === k).slice(0, max) })).filter((g) => g.items.length);
}
