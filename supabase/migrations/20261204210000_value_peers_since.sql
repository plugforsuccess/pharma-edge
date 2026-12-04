-- A big change since the annual report the levels come from (owner, 2026-12-04:
-- GPN after Worldpay): { shares, debt } — the change past the thresholds, else
-- null — from changeSinceReport(); the value list shows a "Changed since report" chip.
alter table public.value_peers add column if not exists since jsonb;
