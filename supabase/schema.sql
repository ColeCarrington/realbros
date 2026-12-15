-- Real Bros league app: database setup.
-- Paste this whole file into Supabase -> SQL Editor -> New query, then Run.
-- Safe to run more than once.

-- League data written by the ESPN sync job (one row "espn", one row "h2h").
create table if not exists public.league_data (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- People on the bet board. uid is the anonymous Supabase user on each phone.
create table if not exists public.players (
  uid uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('m','s')),
  team text,
  name text,
  at timestamptz not null default now(),
  check ((role = 'm' and team is not null) or (role = 's' and name is not null and length(name) between 1 and 24))
);
create unique index if not exists players_one_per_manager on public.players(team) where role = 'm';

create table if not exists public.bets (
  id uuid primary key default gen_random_uuid(),
  by uuid not null references public.players(uid) on delete cascade,
  legs jsonb not null,
  p numeric not null check (p > 0 and p < 1),
  stake numeric not null check (stake > 0 and stake <= 10000),
  status text not null default 'open' check (status in ('open','taken','cancelled')),
  taker text,
  taken_at timestamptz,
  at timestamptz not null default now()
);

create table if not exists public.chat (
  id uuid primary key default gen_random_uuid(),
  by uuid not null references public.players(uid) on delete cascade,
  text text not null check (char_length(text) between 1 and 280),
  at timestamptz not null default now()
);

-- Private settings (the passcode). No policies, so the app can never read it.
create table if not exists public.app_secrets (
  k text primary key,
  v text not null
);

alter table public.league_data enable row level security;
alter table public.players enable row level security;
alter table public.bets enable row level security;
alter table public.chat enable row level security;
alter table public.app_secrets enable row level security;

-- Helper: is the current user a joined member?
create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.players where uid = auth.uid());
$$;

-- Join (or change who you are) with the league passcode.
create or replace function public.join_league(code text, p_role text, p_team text, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  real_code text;
  managers text[] := array['Blake','Vlaad','Sam','Cole','Tyler','Luca','Ryan','Jonny','Andrew','Evan'];
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select v into real_code from public.app_secrets where k = 'passcode';
  if real_code is null or code is distinct from real_code then raise exception 'wrong passcode'; end if;
  if p_role = 'm' then
    if not (p_team = any(managers)) then raise exception 'unknown manager'; end if;
    if exists (select 1 from public.players where role = 'm' and team = p_team and uid <> auth.uid()) then
      raise exception 'manager already claimed';
    end if;
    insert into public.players(uid, role, team, name) values (auth.uid(), 'm', p_team, null)
      on conflict (uid) do update set role = 'm', team = excluded.team, name = null;
  elsif p_role = 's' then
    if p_name is null or length(trim(p_name)) = 0 or length(p_name) > 24 then raise exception 'bad name'; end if;
    insert into public.players(uid, role, team, name) values (auth.uid(), 's', null, trim(p_name))
      on conflict (uid) do update set role = 's', team = null, name = excluded.name;
  else
    raise exception 'bad role';
  end if;
end $$;
revoke all on function public.join_league(text,text,text,text) from public;
grant execute on function public.join_league(text,text,text,text) to anon, authenticated;

-- Policies
drop policy if exists "read league data" on public.league_data;
create policy "read league data" on public.league_data for select using (true);

drop policy if exists "read players" on public.players;
create policy "read players" on public.players for select using (true);
drop policy if exists "leave" on public.players;
create policy "leave" on public.players for delete using (uid = auth.uid());

drop policy if exists "read bets" on public.bets;
create policy "read bets" on public.bets for select using (true);
drop policy if exists "post bets" on public.bets;
create policy "post bets" on public.bets for insert with check (by = auth.uid() and public.is_member() and status = 'open' and taker is null);
drop policy if exists "take or cancel bets" on public.bets;
create policy "take or cancel bets" on public.bets for update using (public.is_member() and status = 'open') with check (public.is_member());

drop policy if exists "read chat" on public.chat;
create policy "read chat" on public.chat for select using (true);
drop policy if exists "send chat" on public.chat;
create policy "send chat" on public.chat for insert with check (by = auth.uid() and public.is_member());
drop policy if exists "delete own chat" on public.chat;
create policy "delete own chat" on public.chat for delete using (by = auth.uid());

-- Live updates
do $$ begin
  begin alter publication supabase_realtime add table public.bets; exception when others then null; end;
  begin alter publication supabase_realtime add table public.chat; exception when others then null; end;
  begin alter publication supabase_realtime add table public.players; exception when others then null; end;
  begin alter publication supabase_realtime add table public.league_data; exception when others then null; end;
end $$;

-- Table privileges (newer Supabase projects don't grant these automatically)
grant usage on schema public to anon, authenticated, service_role;
grant all on public.league_data, public.players, public.bets, public.chat to service_role;
grant select on public.league_data, public.players, public.bets, public.chat to anon, authenticated;
grant delete on public.players to authenticated;
grant insert, update on public.bets to authenticated;
grant insert, delete on public.chat to authenticated;
