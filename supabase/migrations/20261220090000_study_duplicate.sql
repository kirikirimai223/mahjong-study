-- デュプリケート練習：1局 × 1人の席を、人ごとに1回だけ解いた答え
create table public.study_duplicate_answers (
  member_id uuid not null default auth.uid() references public.study_members(id) on delete cascade,
  round_id uuid not null references public.study_rounds(id) on delete cascade,
  seat int not null check (seat between 0 and 3),
  answers jsonb not null default '{}'::jsonb,   -- { 打牌の番号: { tile: 牌, riichi: 立直するか } }
  finished boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (member_id, round_id, seat)
);
create index on public.study_duplicate_answers (round_id, seat);
create trigger study_duplicate_answers_touch before update on public.study_duplicate_answers for each row execute function public.study_touch();

alter table public.study_duplicate_answers enable row level security;
-- 答えはメンバーの誰の分も見える（名前つきで見比べる）。書けるのは自分の分だけ
create policy "members read" on public.study_duplicate_answers for select to authenticated using (public.study_is_member());
create policy "own write" on public.study_duplicate_answers for insert to authenticated with check (public.study_is_member() and member_id = auth.uid());
create policy "own update" on public.study_duplicate_answers for update to authenticated using (public.study_is_member() and member_id = auth.uid()) with check (member_id = auth.uid());
create policy "own delete" on public.study_duplicate_answers for delete to authenticated using (public.study_is_member() and member_id = auth.uid());
revoke all on public.study_duplicate_answers from anon;
