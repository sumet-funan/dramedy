-- Run once the app that names a portfolio on every save is live. The one-per-account
-- keys go, so the same trade or stock can sit in more than one portfolio.

alter table public.transactions drop constraint transactions_no_duplicates;

alter table public.holdings
  drop constraint holdings_pkey,
  drop constraint holdings_one_per_portfolio,
  add primary key (portfolio_id, ticker);

alter table public.stock_status
  drop constraint stock_status_pkey,
  drop constraint stock_status_one_per_portfolio,
  add primary key (portfolio_id, ticker);
