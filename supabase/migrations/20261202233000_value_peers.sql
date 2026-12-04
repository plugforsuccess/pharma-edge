-- Value levels against the industry group (owner, 2026-12-02: "What about
-- industry sector standard to see how far variances are known to stretch" →
-- "Build it"). One row per universe ticker, written nightly by
-- scripts/value-peers.mjs (service role): the group it trades with (grp — the
-- industry fund its daily moves track, src/utils/themes.js; null = moves on
-- its own), and its price multiples at the latest close (pfcf = price to free
-- cash flow per share, pb = price to book; null where they don't apply).
-- The entry chart's Value levels card reads a ticker's row, then its group's
-- rows, and shows where the multiple sits among them (peerRange in
-- src/utils/valueLevels.js). Shared market data — authenticated SELECT,
-- service-role write. Facts only; feeds no rule or ranking.

create table if not exists public.value_peers (
  ticker        text primary key,
  grp           text,
  kind          text not null check (kind in ('company', 'financial')),
  pfcf          numeric,
  pb            numeric,
  fcf_negative  boolean not null default false,
  close         numeric,
  fiscal_end    date,
  as_of         date not null,
  updated_at    timestamptz not null default now()
);
create index if not exists value_peers_grp on public.value_peers (grp);
alter table public.value_peers enable row level security;
drop policy if exists value_peers_select_authenticated on public.value_peers;
create policy value_peers_select_authenticated on public.value_peers for select to authenticated using (true);
