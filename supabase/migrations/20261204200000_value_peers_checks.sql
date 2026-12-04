-- The company checks one by one on the value list (owner, 2026-12-04: "1 of 4
-- company checks but what are the checks"). [{ key, ok }] — ok true / false /
-- null (no data) — from valueChecks(); checks_met / checks_n stay as they are.
alter table public.value_peers add column if not exists checks jsonb;
