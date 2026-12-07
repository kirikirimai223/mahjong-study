-- 宿題・何切る問題集・当日モード

-- 宿題（勉強会ごと。局・局面につなげられる）
create table public.study_homework (
  id uuid primary key default gen_random_uuid(),
  session_id uuid references public.study_sessions(id) on delete cascade,
  title text not null check (length(btrim(title)) > 0),
  tag text not null default '',
  due_on date,
  round_id uuid references public.study_rounds(id) on delete set null,
  position_key text,                       -- 振り返りの局面（'席-打牌の番号'）。なければ局全体
  sort int not null default 0,
  created_by uuid references public.study_members(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.study_homework (session_id);
-- 人ごとの「済み」
create table public.study_homework_done (
  homework_id uuid not null references public.study_homework(id) on delete cascade,
  member_id uuid not null default auth.uid() references public.study_members(id) on delete cascade,
  done_at timestamptz not null default now(),
  primary key (homework_id, member_id)
);
create trigger study_homework_touch before update on public.study_homework for each row execute function public.study_touch();

-- 何切る問題集：問題は AI 解析の悪手から作る。ここは解いた結果だけ（人ごと・問題ごとに最新の1件）
create table public.study_quiz_answers (
  member_id uuid not null default auth.uid() references public.study_members(id) on delete cascade,
  round_id uuid not null references public.study_rounds(id) on delete cascade,
  position_key text not null,              -- '席-打牌の番号'
  picked int,                              -- 選んだ牌（null：あとで解く）
  correct boolean,
  later boolean not null default false,
  answered_at timestamptz not null default now(),
  primary key (member_id, round_id, position_key)
);

-- 当日モード：スマホで進めた「表示中の局」をテレビに出す
alter table public.study_sessions add column live_round_id uuid references public.study_rounds(id) on delete set null;
alter table public.study_sessions add column live_updated_at timestamptz;

alter table public.study_homework enable row level security;
alter table public.study_homework_done enable row level security;
alter table public.study_quiz_answers enable row level security;
create policy "members all" on public.study_homework for all to authenticated using (public.study_is_member()) with check (public.study_is_member());
-- 済みは誰の分も見えるが、付け外しは自分の分だけ
create policy "members read" on public.study_homework_done for select to authenticated using (public.study_is_member());
create policy "own write" on public.study_homework_done for insert to authenticated with check (public.study_is_member() and member_id = auth.uid());
create policy "own delete" on public.study_homework_done for delete to authenticated using (public.study_is_member() and member_id = auth.uid());
create policy "members read" on public.study_quiz_answers for select to authenticated using (public.study_is_member());
create policy "own write" on public.study_quiz_answers for insert to authenticated with check (public.study_is_member() and member_id = auth.uid());
create policy "own update" on public.study_quiz_answers for update to authenticated using (public.study_is_member() and member_id = auth.uid()) with check (member_id = auth.uid());
create policy "own delete" on public.study_quiz_answers for delete to authenticated using (public.study_is_member() and member_id = auth.uid());
revoke all on public.study_homework, public.study_homework_done, public.study_quiz_answers from anon;

-- 当日モードのテレビは、勉強会の行の変更を Realtime で受け取る
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'study_sessions') then
    alter publication supabase_realtime add table public.study_sessions;
  end if;
end $$;
