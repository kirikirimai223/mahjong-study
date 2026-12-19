// AI（NAGAのタイプなど）の名前を画面に出すときの形。保存する名前（並び順・前回の選択の目印）は変えない

/** jandemy の中で解析した印（名前の「・jandemy」の代わりに出す） */
export const LOCAL_MARK = 'ⓙ';

/** 画面に出すAIの名前：「Miai C（ラス回避）・jandemy」→「Miai C（ラス回避）ⓙ」 */
export const aiName = (t: string) => t.replace(/・jandemy$/, LOCAL_MARK);
