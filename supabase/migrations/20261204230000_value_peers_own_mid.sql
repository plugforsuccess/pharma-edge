-- The stock's own 5-year typical and low price ÷ free cash flow (owner,
-- 2026-12-04: filter by "usually 20×+"). Written nightly by value-peers.mjs.
alter table public.value_peers add column if not exists own_mid numeric, add column if not exists own_low numeric;
