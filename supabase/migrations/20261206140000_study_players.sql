-- 名寄せ：牌譜に出てくる名前（リアル麻雀の設定名・別アカウントなど）を1人にまとめる
create table public.study_players (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) > 0),
  created_by uuid references public.study_members(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- 1つの名前は1人にだけ属する
create table public.study_player_aliases (
  alias text primary key check (length(btrim(alias)) > 0),
  player_id uuid not null references public.study_players(id) on delete cascade,
  created_by uuid references public.study_members(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index on public.study_player_aliases (player_id);
create trigger study_players_touch before update on public.study_players for each row execute function public.study_touch();

alter table public.study_players enable row level security;
alter table public.study_player_aliases enable row level security;
create policy "members all" on public.study_players for all to authenticated using (public.study_is_member()) with check (public.study_is_member());
create policy "members all" on public.study_player_aliases for all to authenticated using (public.study_is_member()) with check (public.study_is_member());
revoke all on public.study_players, public.study_player_aliases from anon;
