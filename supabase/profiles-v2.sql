-- Real Bros: profiles with one-time sign-in and PINs.
-- Run once in Supabase -> SQL Editor. It REPLACES the earlier players/bets/chat tables
-- (any test bets or messages are wiped). league_data and the passcode are kept.

create extension if not exists pgcrypto with schema extensions;

drop table if exists public.chat cascade;
drop table if exists public.bets cascade;
drop table if exists public.players cascade;
drop function if exists public.join_league(text,text,text,text);
drop function if exists public.is_member();

-- Everyone who can be "logged in as": 10 managers, Denis, Oscar, plus custom spectators.
create table if not exists public.profiles (
  id text primary key,                 -- 'Cole', 'Denis', or 's:mike' for custom spectators
  kind text not null check (kind in ('m','s')),
  name text not null,
  claimed boolean not null default false,
  uid uuid unique references auth.users(id) on delete set null,  -- the device signed in right now
  at timestamptz not null default now()
);
-- PINs live in their own table that the app can never read.
create table if not exists public.profile_pins (
  id text primary key references public.profiles(id) on delete cascade,
  pin_hash text not null,
  fails int not null default 0
);

insert into public.profiles(id, kind, name) values
  ('Blake','m','Blake'),('Vlaad','m','Vlaad'),('Sam','m','Sam'),('Cole','m','Cole'),('Tyler','m','Tyler'),
  ('Luca','m','Luca'),('Ryan','m','Ryan'),('Jonny','m','Jonny'),('Andrew','m','Andrew'),('Evan','m','Evan'),
  ('Denis','s','Denis'),('Oscar','s','Oscar')
on conflict (id) do nothing;

create table public.bets (
  id uuid primary key default gen_random_uuid(),
  by text not null references public.profiles(id) on delete cascade,
  legs jsonb not null,
  p numeric not null check (p > 0 and p < 1),
  stake numeric not null check (stake > 0 and stake <= 10000),
  status text not null default 'open' check (status in ('open','taken','cancelled')),
  taker text,
  taken_at timestamptz,
  at timestamptz not null default now()
);

create table public.chat (
  id uuid primary key default gen_random_uuid(),
  by text not null references public.profiles(id) on delete cascade,
  text text not null check (char_length(text) between 1 and 280),
  at timestamptz not null default now()
);

alter table public.profiles enable row level security;
alter table public.profile_pins enable row level security;
alter table public.bets enable row level security;
alter table public.chat enable row level security;

create or replace function public.my_pid() returns text
language sql stable security definer set search_path = public as $$
  select id from public.profiles where uid = auth.uid();
$$;

-- Sign in: claim a profile with a new PIN, or log in to a claimed one with its PIN.
-- p_id null + p_name = create a custom spectator.
create or replace function public.claim_profile(code text, p_id text, p_name text, pin text)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare
  real_code text; pid text; nm text; rec public.profile_pins%rowtype;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  select v into real_code from public.app_secrets where k = 'passcode';
  if real_code is null or code is distinct from real_code then raise exception 'wrong passcode'; end if;
  if pin is null or pin !~ '^[0-9]{4}$' then raise exception 'pin must be 4 digits'; end if;

  if p_id is null then
    nm := trim(coalesce(p_name, ''));
    if length(nm) < 1 or length(nm) > 24 then raise exception 'bad name'; end if;
    pid := 's:' || lower(nm);
    if exists (select 1 from public.profiles where lower(name) = lower(nm) and id <> pid) then
      raise exception 'name taken';
    end if;
    insert into public.profiles(id, kind, name) values (pid, 's', nm) on conflict (id) do nothing;
  else
    pid := p_id;
    if not exists (select 1 from public.profiles where id = pid) then raise exception 'unknown profile'; end if;
  end if;

  select * into rec from public.profile_pins where id = pid for update;
  if found then
    if rec.fails >= 10 then raise exception 'profile locked'; end if;
    if rec.pin_hash <> crypt(pin, rec.pin_hash) then
      update public.profile_pins set fails = fails + 1 where id = pid;
      raise exception 'wrong pin';
    end if;
    update public.profile_pins set fails = 0 where id = pid;
  else
    insert into public.profile_pins(id, pin_hash) values (pid, crypt(pin, gen_salt('bf')));
  end if;

  update public.profiles set uid = null where uid = auth.uid() and id <> pid;
  update public.profiles set uid = auth.uid(), claimed = true where id = pid;
  return pid;
end $$;
revoke all on function public.claim_profile(text,text,text,text) from public;
grant execute on function public.claim_profile(text,text,text,text) to anon, authenticated;

-- Sign out on this device (the profile stays claimed; its PIN logs back in).
create or replace function public.sign_out() returns void
language sql security definer set search_path = public as $$
  update public.profiles set uid = null where uid = auth.uid();
$$;
grant execute on function public.sign_out() to authenticated;

drop policy if exists "read profiles" on public.profiles;
create policy "read profiles" on public.profiles for select using (true);

drop policy if exists "read bets" on public.bets;
create policy "read bets" on public.bets for select using (true);
drop policy if exists "post bets" on public.bets;
create policy "post bets" on public.bets for insert with check (by = public.my_pid() and status = 'open' and taker is null);
drop policy if exists "take or cancel bets" on public.bets;
create policy "take or cancel bets" on public.bets for update using (public.my_pid() is not null and status = 'open') with check (public.my_pid() is not null);

drop policy if exists "read chat" on public.chat;
create policy "read chat" on public.chat for select using (true);
drop policy if exists "send chat" on public.chat;
create policy "send chat" on public.chat for insert with check (by = public.my_pid());
drop policy if exists "delete own chat" on public.chat;
create policy "delete own chat" on public.chat for delete using (by = public.my_pid());

grant usage on schema public to anon, authenticated, service_role;
grant all on public.profiles, public.profile_pins, public.bets, public.chat to service_role;
grant select on public.profiles, public.bets, public.chat to anon, authenticated;
grant insert, update on public.bets to authenticated;
grant insert, delete on public.chat to authenticated;

do $$ begin
  begin alter publication supabase_realtime add table public.profiles; exception when others then null; end;
  begin alter publication supabase_realtime add table public.bets; exception when others then null; end;
  begin alter publication supabase_realtime add table public.chat; exception when others then null; end;
end $$;
