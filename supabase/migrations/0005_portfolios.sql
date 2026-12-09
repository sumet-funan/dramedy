-- An account can keep more than one portfolio. What each account had becomes its
-- main portfolio. A row's portfolio must belong to the same account as the row,
-- so row level security on user_id still keeps every account private.
--
-- This step keeps an app loaded before it working: rows saved without a portfolio
-- go to the main one, and the old one-per-account keys stay until 0006.

create table public.portfolios (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  is_main boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, user_id)
);

create unique index portfolios_one_main on public.portfolios (user_id) where is_main;

alter table public.portfolios enable row level security;

revoke all on public.portfolios from anon, public;
grant select, insert on public.portfolios to authenticated;
-- Renaming is the only change, and portfolios are never deleted from the app.
grant update (name) on public.portfolios to authenticated;

create policy "Own portfolios: read" on public.portfolios
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Own portfolios: add" on public.portfolios
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Own portfolios: rename" on public.portfolios
  for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

insert into public.portfolios (user_id, name, is_main)
select id, 'พอร์ตหลัก', true from auth.users;

create function public.main_portfolio() returns uuid
language sql stable security invoker set search_path = ''
as $$
  select id from public.portfolios where user_id = (select auth.uid()) and is_main
$$;

alter table public.transactions add column portfolio_id uuid default public.main_portfolio();
alter table public.holdings add column portfolio_id uuid default public.main_portfolio();
alter table public.stock_status add column portfolio_id uuid default public.main_portfolio();

update public.transactions t set portfolio_id = p.id
from public.portfolios p where p.user_id = t.user_id and p.is_main;
update public.holdings h set portfolio_id = p.id
from public.portfolios p where p.user_id = h.user_id and p.is_main;
update public.stock_status s set portfolio_id = p.id
from public.portfolios p where p.user_id = s.user_id and p.is_main;

alter table public.transactions
  alter column portfolio_id set not null,
  add constraint transactions_portfolio_fkey foreign key (portfolio_id, user_id)
    references public.portfolios (id, user_id) on delete cascade,
  add constraint transactions_no_duplicates_in_portfolio
    unique (portfolio_id, occurred_at, type, ticker, amount_usd);

alter table public.holdings
  alter column portfolio_id set not null,
  add constraint holdings_portfolio_fkey foreign key (portfolio_id, user_id)
    references public.portfolios (id, user_id) on delete cascade,
  add constraint holdings_one_per_portfolio unique (portfolio_id, ticker);

alter table public.stock_status
  alter column portfolio_id set not null,
  add constraint stock_status_portfolio_fkey foreign key (portfolio_id, user_id)
    references public.portfolios (id, user_id) on delete cascade,
  add constraint stock_status_one_per_portfolio unique (portfolio_id, ticker);
