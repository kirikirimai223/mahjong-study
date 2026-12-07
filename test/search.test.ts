import { describe, expect, it } from 'vitest';
import { norm, searchItems, type SearchItem } from '../src/lib/search';

const it0 = (kind: SearchItem['kind'], title: string, hay = title): SearchItem => ({ kind, key: title, mark: '', title, sub: '', href: '/', hay });
const items = [it0('session', '押し引き', '押し引き 2026/12/6 いいだ たなか'), it0('round', '東二局', '東二局 Aのロン 押し引き'), it0('player', 'いいだ'), it0('action', 'NAGAを取り込む')];

describe('searchItems', () => {
  it('すべての語を含むものを種類ごとに返す', () => {
    const g = searchItems(items, '押し引き', 'all');
    expect(g.map((x) => x.kind)).toEqual(['session', 'round']);
    expect(searchItems(items, '押し引き たなか', 'all').map((x) => x.kind)).toEqual(['session']);
  });
  it('種類で絞る', () => {
    expect(searchItems(items, '', 'player').flatMap((g) => g.items.map((x) => x.title))).toEqual(['いいだ']);
  });
  it('全角・半角、カタカナ・ひらがな、大文字・小文字を区別しない', () => {
    expect(norm('ＮＡＧＡ')).toBe('naga');
    expect(searchItems(items, 'naga', 'all')[0].items[0].title).toBe('NAGAを取り込む');
    expect(searchItems(items, 'イイダ', 'all').flatMap((g) => g.items.map((x) => x.title))).toContain('いいだ');
  });
});
