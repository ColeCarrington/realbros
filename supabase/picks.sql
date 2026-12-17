-- Real Bros: weekly matchup picks (the "League picks" poll on the Matchups tab).
-- Paste into Supabase -> SQL Editor -> New query, then Run. Safe to run more than once.
-- Needs profiles-v2.sql (profiles + my_pid) and the ESPN sync's 'logs' row in league_data.

create table if not exists public.picks (
  season int not null,
  week int not null,
  game int not null,            -- ESPN team id of the home side, identifies the matchup
  by text not null references public.profiles(id) on delete cascade,
  pick int not null,            -- ESPN team id picked to win
  at timestamptz not null default now(),
  primary key (season, week, game, by)
);
alter table public.picks enable row level security;

drop policy if exists "read picks" on public.picks;
create policy "read picks" on public.picks for select using (true);
-- No insert/update policies: all writes go through cast_pick below.

-- Picks for the whole week lock at the week's first NFL kickoff (Thursday night),
-- taken from this week's schedule that the ESPN sync stores in league_data 'logs'.
create or replace function public.picks_lock_ms(p_week int) returns bigint
language sql stable security definer set search_path = public as $$
  select min((e.value->>2)::bigint)
  from public.league_data l, jsonb_each(l.data->'cur') as e
  where l.id = 'logs' and (l.data->>'through')::int = p_week and (e.value->>2)::bigint > 0;
$$;

create or replace function public.cast_pick(p_season int, p_week int, p_game int, p_pick int)
returns void language plpgsql security definer set search_path = public as $$
declare
  pid text := public.my_pid();
  lock_ms bigint := public.picks_lock_ms(p_week);
  ok boolean;
begin
  if pid is null then raise exception 'sign in to vote'; end if;
  if lock_ms is not null and (extract(epoch from now()) * 1000) >= lock_ms then
    raise exception 'picks are closed for this week';
  end if;
  select exists (
    select 1 from public.league_data l, jsonb_array_elements(l.data->'games') g
    where l.id = 'espn' and (g->>'wk')::int = p_week and (g->>'h')::int = p_game
      and g->>'a' is not null and p_pick in ((g->>'h')::int, (g->>'a')::int)
  ) into ok;
  if not ok then raise exception 'not a matchup this week'; end if;
  insert into public.picks(season, week, game, by, pick) values (p_season, p_week, p_game, pid, p_pick)
    on conflict (season, week, game, by) do update set pick = excluded.pick, at = now();
end $$;
revoke all on function public.cast_pick(int,int,int,int) from public;
grant execute on function public.cast_pick(int,int,int,int) to authenticated;

-- Live updates for the app.
do $$ begin
  alter publication supabase_realtime add table public.picks;
exception when duplicate_object then null; when undefined_object then null; end $$;
