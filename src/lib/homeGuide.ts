// ホームのいちばん上（あいさつと「今日はどうしますか？」のボタン）の中身。画面から切り離して試せるように純粋な関数だけ
export type HomeAction = { key: string; to: string; label: string; sub?: string };
export type HomeGuide = { title: string; text: string; actions: HomeAction[] };

export type GuideInput = {
  /** 勉強会の一覧（新しい順）。読み込み中は null */
  sessions: { id: string; title: string }[] | null;
  /** 次の勉強会の宿題のうち、まだ終わっていない数（分からなければ null） */
  homeworkLeft: number | null;
  /** 解析を取り込んだ局があるか */
  analyzed: boolean;
  /** 時間帯のあいさつ（「こんにちは」など） */
  hello: string;
};

export function homeGuide({ sessions, homeworkLeft, analyzed, hello }: GuideInput): HomeGuide {
  if (sessions && sessions.length === 0) {
    return {
      title: 'はじめまして！\nまずは勉強会をつくりましょう。',
      text: '勉強会の中に半荘と局を記録していきます。牌譜がなくても、何切るで腕だめしができます。',
      actions: [
        { key: 'new', to: '/sessions?new=1', label: '新しい勉強会をつくる' },
        { key: 'quiz', to: '/quiz', label: '何切るで腕だめしする' },
      ],
    };
  }
  const actions: HomeAction[] = [];
  const latest = sessions?.[0];
  if (latest) actions.push({ key: 'latest', to: `/sessions/${latest.id}`, label: '最新の勉強会に局を記録する', sub: latest.title || '（テーマなし）' });
  if (homeworkLeft && homeworkLeft > 0) actions.push({ key: 'homework', to: '/homework', label: `宿題をやる（残り${homeworkLeft}つ）` });
  actions.push(analyzed
    ? { key: 'quiz', to: '/quiz', label: 'AIと分かれた場面を何切るで解く' }
    : { key: 'quiz', to: '/quiz', label: '何切るで腕だめしする' });
  return {
    title: `${hello}！\n今日はどうしますか？`,
    text: analyzed ? 'AIと分かれた1打を、ひとつずつ振り返ってみましょう。' : 'NAGA などの解析を取り込むと、AIとの比べっこができます。',
    actions,
  };
}
