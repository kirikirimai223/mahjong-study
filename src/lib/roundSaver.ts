/**
 * 局の保存の順番と「まだ保存していない変更があるか」を管理する（画面や通信には触らない）。
 * - 書き込みは1つずつ。前の書き込みが終わってから、そのときの最新の中身を書く
 * - 書き込んでいる間に変わった分は、保存済みにしない
 */
export type SaverState = 'saved' | 'dirty' | 'saving' | 'error';

export function createSaver<T>(write: (withJson: boolean) => Promise<T>, onState: (s: SaverState) => void) {
  let rev = 0; // 入力が変わった回数
  let saved = 0; // 保存できた所
  let tail: Promise<unknown> = Promise.resolve();
  return {
    /** 入力が変わった */
    touch() { rev++; onState('dirty'); },
    /** 保存していない変更がある（保存中・保存に失敗したときも含む） */
    dirty: () => saved < rev,
    save(withJson: boolean): Promise<T> {
      const p = tail.then(async () => {
        const at = rev;
        onState('saving');
        try {
          const out = await write(withJson);
          saved = at;
          onState(saved < rev ? 'dirty' : 'saved');
          return out;
        } catch (e) { onState('error'); throw e; }
      });
      tail = p.catch(() => {});
      return p;
    },
  };
}
