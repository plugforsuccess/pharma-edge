-- The value list (owner, 2026-12-04: "a new master list that pushes stocks
-- trading below their value levels"). value_peers gains each ticker's value
-- levels at the latest close, so /charts/value can list every universe stock
-- at or under one: the 52-week low, cash per share (cash burners), which
-- levels the close is at or under, the company checks met, and a 3-month
-- sparkline. Written nightly by scripts/value-peers.mjs (service role); the
-- existing authenticated SELECT policy covers the new columns. Facts only.
alter table public.value_peers
  add column if not exists low52       numeric,
  add column if not exists cps         numeric,
  add column if not exists levels      jsonb,
  add column if not exists at_levels   text[] not null default '{}',
  add column if not exists checks_met  int,
  add column if not exists checks_n    int,
  add column if not exists spark       numeric[];
create index if not exists value_peers_at on public.value_peers using gin (at_levels);
