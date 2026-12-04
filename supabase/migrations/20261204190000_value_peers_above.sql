-- Far above value levels (owner, 2026-12-04: "companies that are overvalued
-- with likelihood of reversal should be pushed too" → facts now, a test before
-- any reversal wording). value_peers gains where today's price-to-free-cash-flow
-- sits: own_above = share of the stock's own past-5-year days with a lower
-- multiple, own_high = its 95th-percentile multiple, grp_above = share of its
-- group with a lower multiple. Written nightly by scripts/value-peers.mjs.
alter table public.value_peers
  add column if not exists own_above numeric,
  add column if not exists own_high  numeric,
  add column if not exists grp_above numeric;
