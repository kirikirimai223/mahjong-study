// ホーム（最初の画面）：あいさつと大きなボタン → AIとの一致率 → 今日の局 → 記録した局 → 最新の勉強会 → 使う順番
import { useEffect, useState } from 'react';
import { InstallHint } from '../lib/install';
import { errorText, supabase, type StudySession } from '../lib/supabase';
import { HomeStats } from './HomeStats';
import { StartSteps } from '../components/StartSteps';

export function Home() {
  const [rows, setRows] = useState<StudySession[] | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    supabase.from('study_sessions').select('*').order('held_on', { ascending: false }).order('created_at', { ascending: false })
      .then(({ data, error }) => (error ? setErr(errorText(error)) : setRows(data as StudySession[])));
  }, []);
  return (
    <main>
      <InstallHint />
      {err && <p className="bad">{err}</p>}
      <HomeStats sessions={rows} />
      <StartSteps />
    </main>
  );
}
