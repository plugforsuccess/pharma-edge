# CLAUDE.md — Cash Moves

> Onboarding document for any AI agent or developer touching this repo.
> Read this before changing code. Decisions in here were made deliberately.
>
> **Brand history:** the project started as **Pharma Edge** (biotech catalysts),
> rebranded to **Wiley Edge**, and now ships as **Cash Moves** (cashmoves.io)
> focused on GEX, options flow, and dealer positioning. The repo directory,
> GitHub repo (`plugforsuccess/pharma-edge`), Fly.io app (`pharma-edge`),
> and Supabase ref (`rghoynbaykeyjbhqmaff`) keep their original names — those
> are infrastructure identifiers, not customer-facing, and renaming would
> orphan production. **The product name is "Cash Moves" everywhere
> user-visible. Never expose old names in UI, emails, push subjects, OG
> tags, or shareable copy.**
>
> Naming conventions to apply consistently:
>   * Main dashboard → "The Tape"
>   * Individual alert / signal → "A Move" (plural "Moves")
>   * Watchlist → "Favorites" (★; was "Tracking" — owner, 2026-10-19)
>   * Premium tier → "Pro" (formerly "Cash Moves Pro")
>   * Top tier → "Elite" (formerly "Inner Circle")
>   * GEX dashboard → "HeatPulse™"
>   * Zero-gamma level → "The Flip"
>   * Largest dealer position → "The Wall"
>
> The DB table `signals` and column names are **not** renamed — the
> immutability/hash trigger contract depends on them. Apply the
> naming conventions to UI strings only.

---

## Status

**The biotech-catalyst pipeline was fully retired on 2026-05-09.** The app
is now GEX/options-flow only. The legacy 90-day paper-trading wall was
sunset on 2026-05-09 (`signals.trade_type` is still tracked per signal so
TrackRecord can filter, but the wall is no longer enforced).

**Database (`rghoynbaykeyjbhqmaff`):** Core: `profiles`, `watchlist`,
`signals`, `outcomes`, `scanner_runs`, `alerts`, `claude_calls`,
`push_subscriptions`, `order_history`, `tastytrade_sessions`,
`gex_snapshots`, `dxlink_quotes`. Retained but no longer written:
`scanner_candidates`, `candidate_drafts` (legacy biotech queue +
autosave; kept so historical RLS + foreign keys still resolve, with no
new rows post-sunset). View: `public_record`. `gex_snapshots` is the
5-minute response cache for `compute-gex` (shared across users — market
data, not user data; authenticated SELECT, service-role write only).
`dxlink_quotes` is the live price cache populated by the `dxlink-worker`
Fly.io service: per-symbol bid/ask/mid/iv/gamma/delta/theta/vega/open_interest/day_volume/prev_close,
upserted on every dxFeed frame; authenticated SELECT, service-role write
only. RLS on all tables, immutability + server-side hash triggers on
`signals`/`outcomes`. `outcomes` is 1:1 with `signals` (UNIQUE).
`claude_calls` is the per-user rate-limit + cost ledger AND the
full-fidelity post-mortem record: each row carries `ticker`,
`prompt_input` (system + messages sent), `prompt_output` (the entire
Anthropic response), `matrix_at_call` (GEX matrix visible to Claude at
the moment of the call), `duration_ms`, and `error`. Write-once via
service role; SELECT own + admin SELECT all. The companion FK lives on
`signals.originating_claude_call_id` with the chosen play stored at
`signals.claude_chosen_play` and the counterfactual rejected plays at
`signals.claude_other_plays` — together these let every future trade be
reconstructed with the exact prompt, response, matrix, and "what else
was on the table". `push_subscriptions` stores
the user's PushSubscription tuples. `order_history` is the broker-order
audit log — SELECT-own for authenticated, INSERT/UPDATE/DELETE
service-role only. `tastytrade_sessions` is a singleton (`id=1`) caching
the broker session token; service-role only. The hash triggers compute
SHA-256 over a manually-built JSON payload (`to_json` per value, no
whitespace) so JS `JSON.stringify` of the same data is byte-identical
and verification is real. Admin-only views (`admin_cost_daily`) gate on
`profiles.is_admin`.

**Frontend:** Vite + React + Tailwind v4 PWA. Pages: `Login`, `Dashboard`
("The Tape" — GEX strip + Suggested Plays + Open Positions + watch-only
moves), `SignalDetail` (`maybeSingle`, formatted market cap, hash badge,
`LogOutcomeModal` + `StopLossCheck` + `StrikePriceCalculator` wired in;
legacy biotech rows render their drug/indication/catalyst-type fields
conditionally on `signal_source='biotech_catalyst'`), `LogSignal` (4-step
GEX-only flow: Trade Setup → Strike & Thesis → Pre-trade Checklist →
Confirm), `Calendar`, `Rules`, `Settings` (display name, leaderboard username +
visibility toggle, risk fields, watchlist, sign-out), `OptionCalculator`
(standalone calculator at `/calculator`), `Markets` (HeatPulse +
Suggested Plays), `Flow`,
`Reasoning` (regime/confidence drift), `Glossary`, `LearnIndex` + 5 learn
articles, `Admin` (owner-only — gated by `profiles.is_admin`),
`Leaps` (`/leaps`, after-tax LEAPS + Exit Targets) and `LeapsOnboarding`
(`/leaps/onboarding`).

**Cut from the MVP (2026-10-02):** `TrackRecord` (`/record` → redirects
to `/leaps`) and the public profile (`/u/:slug`, legacy `/r/:slug` →
redirect to `/`), plus the Vercel edge middleware and `/api/og/[slug]`
share-preview route that only served them. Signal hashing + GitHub
anchoring are unchanged — the proof layer still exists, it just has no
public page. The `profile-public-data` / `profile-view-track` edge
functions are still deployed but unused by the app.
Components: `LogOutcomeModal`, `StopLossCheck`, `StrikePriceCalculator`
(40% premium cap, spreads only — no naked options, position size from
2% rule), `SuggestedPlays`, `MarketPulse`, `OpenPositions`,
`NotificationCenter`, `InstallPrompt`, `ErrorBoundary`. Hook:
`useDteMonitor` runs once per day per session, idempotent on
`alerts(signal_id, alert_type='stop_loss_triggered', sent_at::date)`,
fires when DTE < 21 on active real-money signals. Lazy loading: most
non-critical pages are code-split, with `Suspense` wrapping the layout
`<Outlet />`. Plus env-var guard in `supabase.js`, SHA-256 verifier
(`utils/hash.js`) matching the DB triggers, timezone-safe `daysUntil`
helper, service worker (production-only registration), iOS safe-area
handling.

**Hash anchoring:** Two scripts in `scraper/` driven by
`.github/workflows/anchor-signals.yml` on `0 12:30 * * *` cron (= 7:30am
ET standard, 8:30am ET DST). `anchor_signals.py` reads the canonical
`signal_hash` (DB-trigger computed) from any signal where
`github_commit_sha IS NULL`, writes a `<YYYY-MM-DD>.json` file into the
public-record repo, and persists the anchored signal IDs to
`_anchored_ids.json`. The workflow then commits + pushes the public-record
repo, captures `git rev-parse HEAD`, and runs `update_anchor_shas.py`
which UPDATEs `signals.github_commit_sha` + `hash_anchored_at`.
**Prerequisites:** create a public GitHub repo (e.g.
`plugforsuccess/pharma-edge-public-record`); add a `GH_PAT` secret with
write access to that repo only; set the `PUBLIC_RECORD_REPO` Actions
variable to its full name; set `VITE_PUBLIC_RECORD_REPO` in Vercel env.

**Edge functions:**
- `suggest-plays` v33+ (`verify_jwt=true`). Given a ticker, fetches the
  live GEX matrix from `compute-gex` and asks Claude Sonnet 4.6 to
  propose 0–5 spread trade ideas that fit the GEX playbook (regime A/B,
  walls, flip, secondary Greeks DEX/VEX/CEX) AND the Cash Moves rules
  (R/R ≥ 1:1.5, 2% sizing, 21+ DTE except pin trades, max 40%
  debit-of-width, no naked options). Server-filters every play that
  doesn't clear R/R ≥ 1.5 + EV edge ≥ 0. Per-user rate limit via
  `claude_calls` (30/hr default, configurable via
  `CLAUDE_RATE_LIMIT_PER_HOUR`). 5-min response cache via
  `play_suggestions` table. Logs token attribution + cost to
  `claude_calls`. **Requires `ANTHROPIC_API_KEY`.**
- `send-alerts` v2 (`verify_jwt=true`, **service-role-only**). Decodes
  the JWT and rejects anything that isn't `role: service_role`. Handles
  `catalyst_approaching_14d` / `catalyst_approaching_7d` /
  `catalyst_tomorrow` / `outcome_reminder`. Sends Resend email AND fans
  out web-push to every active row in `push_subscriptions` for the
  target user (404/410 subs auto-pruned). Push failures don't fail the
  request. **Requires `RESEND_API_KEY`, `APP_URL`** + (for push)
  `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`. Push is
  skipped silently when VAPID keys are unset.
- `place-order` v1 (`verify_jwt=true`). Submits a multi-leg debit limit
  order to Tastytrade. Derives `user_id` from the verified JWT (never
  trusts request body), validates that the signal is the user's and
  still active, refuses a second OPEN order while one is in flight
  (`409`), builds OCC option symbols, posts to
  `/accounts/:n/orders`, logs to `order_history` via service role, and
  reflects status onto the signal. **Auth: OAuth2 refresh-token grant**
  — requires `TASTYTRADE_CLIENT_ID`, `TASTYTRADE_CLIENT_SECRET`,
  `TASTYTRADE_REFRESH_TOKEN`. Sandbox base URL defaults to
  `api.cert.tastyworks.com`; override with `TASTYTRADE_BASE_URL` for
  prod.
- `get-account` v4 (`verify_jwt=true`). Lists Tastytrade accounts the
  bot has access to with balances. Treats every account on the cert
  (sandbox) base URL as paper for UX-warning purposes.
- `compute-gex` v6+ (`verify_jwt=true`). Returns Gamma Exposure (GEX) by
  strike for a single ticker so `/markets` can render the heatmap.
  **Primary: `dxlink_quotes`** (real-time from the dxlink-worker).
  **Fallback: Yahoo `/v7/finance/options/{symbol}`** (15-min delayed,
  Black-Scholes gamma in-edge) — used when the worker hasn't subscribed
  to the requested ticker, the rows are >30s stale, or DXLink is down.
  Response includes `source: 'dxlink' | 'yahoo'` so the UI can label
  freshness. 5-minute snapshot cache via `gex_snapshots`; `refresh:true`
  bypasses. Yahoo path uses cookie+crumb auth. Every successful matrix
  compute also UPSERTs into `gex_history` keyed to a 5-min bucket — cron
  callers (`archive=true`) await the write; user calls fire-and-forget
  via `EdgeRuntime.waitUntil` so the time-series stays populated even
  when the GitHub Actions snapshot cron is broken.
- `ldp-onboarding` v2 (`verify_jwt=true`). The only write path into
  `ldp_risk_profiles`. Used by `/leaps/onboarding` (first run) and
  `/settings` (partial updates: risk answers, catalyst plays, Exit
  Target ladder, tax — each optional). Changing risk answers needs the
  current disclosures accepted in the request or already on file. Takes
  the LEAPS bot answers, computes the risk tier
  (`_shared/ldpRiskTier.ts`, a mirror of `ldp/risk.py` kept in parity
  by `ldp/tests/fixtures/risk_tier_cases.json` + `npm run ldp:risk:check`),
  and writes `ldp_risk_profiles` (service role) + `leaps_tax_profiles`.
  Never sets `account_tier` — new users default to self-directed.
  Requires the current `LDP_DISCLOSURES_VERSION` to be accepted.
- `entry-scan` (`verify_jwt=true`, **service-role only**; owner,
  2026-10-03: "ensure the next entry"). Daily after the close
  (`.github/workflows/entry-scan.yml`, 21:20 UTC weekdays;
  `workflow_dispatch` defaults to a dry run). For users with
  `profiles.entry_alerts` (default on; Settings → Entry Alerts, saves on
  tap) it checks their Tracking (`watchlist`) + open share / option
  holdings tickers (max 80, shared across users, Yahoo in batches of 6)
  and alerts when the **LEAPS buy zone turns YES** (default thresholds —
  users' adjusted thresholds live on their devices; one alert per
  buy-zone cluster, started within the last 3 trading days) or a **weekly
  Hardening bull** fires in the last two completed weeks (the current
  week counts once the latest daily bar is a Friday). Each alert is an
  `alerts` row (`alert_type` `entry_buy_zone` / `entry_hardening_bull`,
  new `ticker` + `event_date` columns, unique index `alerts_entry_once`
  on (user_id, alert_type, ticker, event_date) — re-runs are no-ops) plus
  web-push to the user's devices (skipped without VAPID keys); the bell
  shows them and tapping opens `/charts/entry/:ticker`. The decision is
  `src/utils/entryEvents.js` (`npm run entryevents:check`); the edge
  function runs **generated copies** of `entryEvents.js`, `indicators.js`
  and `signalSuite.js` in `_shared/` — edit `src/utils/`, then
  `npm run indicators:sync` (`indicators:check` fails when a copy is
  stale). POST `{ dry_run: true }` reports without writing.
- `monitor-positions` v1+ (`verify_jwt=true`). Polls Tastytrade
  `/accounts/:n/orders` for active orders and reconciles fill status
  onto `order_history`. Triggered by
  `.github/workflows/monitor-positions.yml`.

**Retired (2026-05-09):**
- `analyze-signal` — biotech filing analysis. Source deleted; deployed
  function returns 410 Gone for any stale client.
- `fetch-filings` — SEC/CT.gov/FDA bundle fetcher used only by
  AnalyzeFilingPanel. Source deleted; deployed function returns 410 Gone.

Both are still listed in the Supabase dashboard but unreachable from
the frontend. Delete them via dashboard whenever convenient.

**DXLink streaming worker (`dxlink-worker/`):** Long-running Deno process
on Fly.io. OAuth refresh-token grant to mint a Tastytrade access_token,
exchanges it for a DXLink streamer token via `/api-quote-tokens`, opens
one WebSocket to `tasty-openapi-ws.dxfeed.com/realtime`, subscribes to:
equity `Quote` for ~15 curated tickers, and per-option `Quote` + `Greeks`
+ `Summary` for the front 2 expirations within ATM ± 25%. Every event
lands in an in-memory shadow Map keyed by streamer symbol; a 750ms flush
loop upserts dirty rows into `public.dxlink_quotes`. Reconnects with
exponential backoff (max 60s), refreshes the streamer token at ~22h,
refreshes the chain plan every 4h. Memory ~150MB, CPU near-zero outside
market hours. **Deploy:** see `dxlink-worker/README.md`. The worker MUST
run on Tastytrade production base URL (`api.tastyworks.com`) — sandbox
DXLink delivers mock data only.

**Catalyst alert worker:** `scraper/send_alerts.py` invoked by
`.github/workflows/send-catalyst-alerts.yml` on `0 13 * * *` (= 8am ET
standard, 9am ET DST). For each active signal it computes
`(catalyst_date - today)` and calls the `send-alerts` edge function with
the right `alert_type` (14d / 7d / 1d / outcome reminder day-after).
Idempotent: skips if `(signal_id, alert_type)` already in `alerts`.
LogSignal mirrors the spread expiry into `catalyst_date` at insert
time, so this worker fires "expiry approaching" alerts on GEX-flow
signals naturally — no GEX-specific code path needed. Required secrets:
`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.

**In-app notifications:** `NotificationCenter` in the dashboard header
subscribes to `alerts` realtime (per-user channel `alerts:${user.id}`),
shows a 20-row dropdown with unread badge, marks read on open. PWA
service worker has `push` + `notificationclick` handlers wired.
Server-side push delivery: Settings → "Push Notifications → Enable" calls
`enablePushNotifications` in `src/utils/pwa.js` which subscribes via
`pushManager.subscribe`, upserts the `(endpoint, p256dh, auth)` tuple
into `push_subscriptions`, and `send-alerts` then fans out encrypted
web-push using the VAPID private key. Generate a keypair with
`npx web-push generate-vapid-keys`; the public half goes into
`VITE_VAPID_PUBLIC_KEY` (Vercel env), the private half into
`VAPID_PRIVATE_KEY` (Supabase secret) along with `VAPID_PUBLIC_KEY`
(server-side) and `VAPID_SUBJECT` (a `mailto:` URI).

**Still pending (post-MVP):**
- PWA icon binaries (`public/icon-192.png`, `public/icon-512.png`)
- `pharma-edge-public-record` GitHub repo (must be created manually) —
  anchor workflow will fail until it exists and `GH_PAT` +
  `PUBLIC_RECORD_REPO` are set
- Auto -50% stop-loss trigger needs a live option price feed;
  `useDteMonitor` only covers DTE < 21 today
- Resend `onboarding@resend.dev` sender works only for the Resend
  account owner — switch to a verified custom domain before opening
  signups
- Order monitoring expansion — fill-status polling exists, but
  automated profit-take + stop-loss close orders + push-on-fill alerts
  still pending
- Tastytrade auth flip from sandbox → prod base URL once paper trading
  is done

Treat file paths and component names from the unimplemented sections as
the build contract, not as things you can import.

---

## What This Project Is

**Cash Moves** (cashmoves.io) is a real-time options flow and gamma
exposure platform that surfaces where institutional money is actually
positioned. Built by Cameron Wiley.

Positioning: same brand tier as Unusual Whales — built for serious
traders who want dealer positioning, unusual options activity, and GEX
levels in one tape. Comparable, not feature-clone.

The app does four things:
1. **HeatPulse™** — live GEX by strike for the streamed-ticker universe
   (SPY/QQQ/IWM/AAPL/etc.) with "The Flip" (zero-gamma level) and "The
   Wall" (largest dealer position) called out. dxlink-worker streams
   Greeks + OI in real time during RTH.
2. **Flow** — live options-print stream with UOA detection. Surfaces
   where the size is going strike by strike.
3. **Suggested Plays** — Claude reads the GEX matrix + flow + secondary
   Greeks (DEX/VEX/CEX) and proposes 0–3 spread setups that fit the
   user's account-size rules.
4. **Immutable track record** — every signal locked is SHA-256 hashed
   and anchored to a public GitHub commit. Public profile at `/r/:slug`
   is the credibility layer.

**This is not a toy project. Real capital trades off these signals.**

---

## Repo Structure

```
pharma-edge/
├── CLAUDE.md
├── .env.local                       ← Never commit. Never log.
├── package.json
├── vite.config.js
├── index.html
│
├── public/
│   ├── manifest.json
│   ├── sw.js
│   ├── icon-192.png
│   └── icon-512.png
│
├── src/
│   ├── main.jsx
│   ├── App.jsx
│   ├── index.css
│   │
│   ├── context/AuthContext.jsx
│   ├── lib/
│   │   ├── supabase.js
│   │   └── design.js
│   ├── utils/
│   │   ├── hash.js                  ← SHA-256 signal hashing. Do not modify.
│   │   └── pwa.js
│   ├── hooks/
│   │   ├── useDteMonitor.js
│   │   └── useSubscription.js
│   ├── components/
│   │   ├── Layout.jsx
│   │   ├── LogOutcomeModal.jsx
│   │   ├── StopLossCheck.jsx
│   │   ├── NotificationCenter.jsx
│   │   ├── InstallPrompt.jsx
│   │   ├── StrikePriceCalculator.jsx
│   │   ├── SuggestedPlays.jsx
│   │   ├── MarketPulse.jsx
│   │   ├── OpenPositions.jsx
│   │   └── ErrorBoundary.jsx
│   └── pages/
│       ├── Login.jsx
│       ├── Dashboard.jsx            ← The Tape
│       ├── SignalDetail.jsx
│       ├── LogSignal.jsx            ← 4-step GEX-only flow
│       ├── Calendar.jsx
│       ├── Leaps.jsx                ← /leaps — after-tax LEAPS + Exit Targets
│       ├── LeapsOnboarding.jsx      ← /leaps/onboarding
│       ├── Rules.jsx
│       ├── Settings.jsx
│       ├── OptionCalculator.jsx
│       ├── Markets.jsx
│       ├── Flow.jsx
│       ├── Reasoning.jsx
│       ├── Glossary.jsx
│       ├── LearnIndex.jsx
│       ├── learn/                   ← 5 learn articles
│       └── Admin.jsx                ← Owner-only (is_admin = true)
│
├── supabase/
│   ├── migrations/
│   └── functions/
│       ├── compute-gex/
│       ├── suggest-plays/
│       ├── send-alerts/
│       ├── place-order/
│       ├── get-account/
│       └── monitor-positions/
│
├── dxlink-worker/                   ← Fly.io Deno streaming worker
│
└── scraper/                         ← Hash anchoring + catalyst alerts
    ├── db/supabase_client.py
    ├── anchor_signals.py
    ├── update_anchor_shas.py
    ├── send_alerts.py
    ├── requirements.txt
    └── .env.example
```

---

## Tech Stack

| Layer | Technology | Notes |
|---|---|---|
| Frontend | React + Vite + Tailwind | Mobile-first PWA |
| Routing | React Router v6 | Lazy-loaded non-critical pages |
| Auth | Supabase Auth | Email/password only |
| Database | Supabase PostgreSQL | RLS on all tables |
| Edge Functions | Supabase Edge Functions (Deno) | Claude API, Tastytrade, Resend |
| AI Analysis | Anthropic Claude Sonnet | `claude-sonnet-4-6` (current Sonnet 4.x) |
| Email | Resend | Production requires a verified custom domain |
| Streaming Greeks | dxFeed (via Tastytrade DXLink) | Long-running Fly.io Deno worker |
| Options Execution | Tastytrade API | OAuth2 refresh-token grant |
| Hash Anchoring | GitHub public repo | `pharma-edge-public-record` |
| Hosting | Vercel | Auto-deploys from the repo's default branch |

---

## Environment Variables

**Frontend** (`.env.local` — never commit):
```
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
VITE_VAPID_PUBLIC_KEY=
VITE_PUBLIC_RECORD_REPO=
```

**Vercel Edge Middleware + OG image** — REMOVED 2026-10-02 with the
public profile page; the vars below are no longer read and can be
deleted from Vercel. (Kept here for history.) (set in Vercel → Project Settings →
Environment Variables, scope: all environments):
```
SUPABASE_URL=                  # same value as VITE_SUPABASE_URL
SUPABASE_ANON_KEY=             # same value as VITE_SUPABASE_ANON_KEY
APP_URL=https://pharma-edge.vercel.app
```
The middleware (`middleware.js`) and OG image route (`api/og/[slug].js`)
run at the **edge runtime**, where `VITE_*` vars are NOT exposed —
those are inlined into the client bundle at build time only. The
middleware emits an `x-cash-moves-middleware: pass:missing-env` response
header (visible via `curl -I`) when these are unset; that's the
diagnostic if SSR share previews stop working.

**Supabase Edge Function Secrets** (set via `supabase secrets set`):
```
ANTHROPIC_API_KEY=
SUPABASE_SERVICE_ROLE_KEY=
RESEND_API_KEY=
TASTYTRADE_CLIENT_ID=
TASTYTRADE_CLIENT_SECRET=
TASTYTRADE_REFRESH_TOKEN=
VAPID_PUBLIC_KEY=
VAPID_PRIVATE_KEY=
VAPID_SUBJECT=
APP_URL=
```

**GitHub Actions Secrets** (repo Settings → Secrets → Actions):
```
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_ACCESS_TOKEN=
GH_PAT=
```

**Rules:**
- Never log any of these values anywhere
- Never hardcode any key in source code
- Never commit `.env.local`
- `SUPABASE_SERVICE_ROLE_KEY` is a superuser key — only use in
  server-side code (Edge Functions, GitHub Actions). Never in frontend.
- `VITE_SUPABASE_ANON_KEY` is safe for frontend — RLS protects the data

---

## Database — Critical Rules

### Supabase Project
- Project name: `pharma-edge`
- All tables have RLS enabled — do not disable it

### The Immutability Constraint
**This is the most important database rule in the entire project.**

The `signals` table has a trigger `enforce_signal_immutability` that
prevents editing `thesis`, `direction`, `catalyst_date`, `logged_at`,
`signal_hash`, and `user_id` after a signal is created. This is
intentional and permanent. Do not remove it. Do not work around it. The
entire credibility of the track record depends on this constraint.

Additionally, RLS does **not** grant DELETE on `signals` or `outcomes` —
they are write-once. To retract a signal, set `status = 'dismissed'`.
Never edit core thesis fields, never delete a signal.

### Server-Side Hashing
The canonical SHA-256 hash for signals and outcomes is computed by
Postgres triggers (`signals_compute_hash`, `outcomes_compute_hash`)
using `pgcrypto`. The frontend hash function in `src/utils/hash.js` is a
verification tool — it must produce the same hash as the DB given
identical inputs. When the two diverge, the DB wins.

### Tables Overview

```
profiles            ← extends auth.users; account_size, public settings, is_admin
watchlist           ← user-curated ticker list (no automated scanning)
signals             ← core table, IMMUTABLE thesis fields after insert
outcomes            ← logged after expiry resolves, also hashed
scanner_runs        ← legacy audit log (no new rows post-sunset)
alerts              ← notification history
public_record       ← VIEW (security_invoker=true) — anon-readable curated subset
scanner_candidates  ← retained empty (legacy biotech queue, no new writes)
candidate_drafts    ← retained empty (legacy biotech autosave, no new writes)
claude_calls        ← per-call rate-limit + cost ledger (suggest-plays writes)
push_subscriptions  ← VAPID push subscriber tuples
order_history       ← Tastytrade order audit log
tastytrade_sessions ← singleton id=1, OAuth access_token cache
gex_snapshots       ← compute-gex 5-min response cache
dxlink_quotes       ← live per-symbol price + greeks cache
admin_cost_daily    ← VIEW — daily cost rollup for /admin (security_invoker)
tax_year_config     ← federal brackets / LTCG thresholds / NIIT per tax year (is_current = one row)
state_tax_rates     ← per (tax_year, state) ordinary + LTCG brackets, confidence flag
leaps_tax_profiles  ← per-user after-tax inputs (portfolio, allocation, filing status, income, state, targets, CPA override)
leaps_positions     ← per-user LEAPS positions (basis, current value, purchase date) — manual today
ldp_risk_profiles   ← LDP engine risk tier + capping rule per user (service-role write only)
ldp_audit_log       ← LDP append-only audit of every trade / suggestion / skip / hold
company_quality     ← nightly SEC cash-flow verdict per leader ticker (+ steps per 10-K)
basket_record       ← append-only forward record of the strongest-10 quality basket
value_peers         ← nightly price multiples + industry group per universe ticker (Value levels card)
leaps_position_marks ← one value per holding per day (trigger-written on every price save) — feeds /charts
```

### RLS Policy
Every authenticated policy uses `(select auth.uid()) = user_id` (cached
form — required, see Supabase `auth_rls_initplan` lint). The
`public_record` view runs as `security_invoker=true`; anon reads are
governed by `*_select_public` policies on `profiles`/`signals`/`outcomes`
plus column-level `GRANT SELECT (...) TO anon`. Admin SELECT policies on
`claude_calls`, `profiles`, `signals`, `outcomes`, `scanner_runs` add
read-all for `is_admin = true` rows. Do not add policies that bypass
user isolation.

---

## Signal Flow — How the App Works

```
1. SUGGESTED PLAYS (interactive — /markets)
   User picks a ticker; suggest-plays edge function fetches GEX matrix
   from compute-gex, asks Claude Sonnet 4.6 for 0-5 spreads, server
   filters by R/R ≥ 1.5 + EV edge ≥ 0, returns top 3.

2. LOG SIGNAL (4-step flow — /log)
   Step 1: Trade Setup (ticker + spread expiration)
   Step 2: Strike & Thesis (calculator runs; spread strikes locked in)
   Step 3: Pre-trade Checklist (all 10 required)
   Step 4: Confirm + Lock
            SHA-256 hash generated by DB trigger
            Signal inserted — immutability trigger activates

3. POSITION MONITORING (send_alerts.py, 8am ET)
   Checks all active signals
   Sends 14d / 7d / 1d expiry-approaching alerts
   Sends outcome reminder (day after expiry)

4. HASH ANCHORING (anchor_signals.py, 8:30am ET)
   Fetches unhashed signals
   Writes hash file to pharma-edge-public-record repo
   GitHub commit SHA stored back to signal record

5. OUTCOME LOGGING (manual, user-triggered)
   3-step modal: what happened → P&L → rules followed
   Outcome hash generated
   Signal status → 'closed'

6. PUBLIC RECORD (/r/:slug)
   No auth required
   Reads public_record view
   Shows hashes + GitHub commit links
```

---

## Claude API Usage

### Model
Always use `claude-sonnet-4-6` (current Sonnet 4.x). When a newer Sonnet
ships, bump deliberately and re-run the prompt regression set; do not
auto-upgrade.

### Edge Functions Only
Claude API calls happen exclusively in Supabase Edge Functions. Never
call the Anthropic API from the React frontend — the API key would be
exposed.

### Prompt Caching
`suggest-plays` marks its system prompt with `cache_control: ephemeral`
so warm calls read the static prefix at the cache-read rate (~$0.30/M)
instead of the full input rate (~$3/M). Token attribution + cost are
logged on every `claude_calls` row at insert time using the model's
per-token rates, so historical rows preserve the price they were charged
at even when Anthropic's pricing changes later.

### Token Budget
`max_tokens: 2000` for `suggest-plays`. Do not raise without a reason.

---

## Trading Rules Embedded in the App

These rules are not suggestions — they are encoded in the suggest-plays
server filter (R/R + EV gate), the calculator's premium-of-width caps,
and the stop-loss UI. Do not remove or soften them.

**Entry:**
- Clear king-node thesis: trade is targeting the call wall, the put
  wall, or a flip break
- Regime supports the direction (Regime A → pin / fade / sell premium;
  Regime B → directional / breakout / long premium)
- EV edge ≥ 0: the IV-implied PoP must beat the breakeven PoP the
  structure mathematically needs
- R/R ≥ 1:1.5 (target 1:2) — server-filtered in suggest-plays before
  plays reach the client
- Don't enter at vol extremes (regime flip in progress, IV blow-off)
- Confirm flow + GEX agree; mismatch = transition signal, reduce
  conviction or wait

**Position Sizing:**
- Max 2% of account per spread (max-loss-per-spread × contracts ≤ 2%
  of NLV). Manual override allowed in PlaceOrderPanel + LogSignal step
  2 with a visible % warning when exceeded
- Max 20% of account in any single underlying
- **GEX spread auto-trade minimum: $25,000 NLV** (owner, 2026-10-03).
  The bot places no spread auto-trades below it, and live mode must read
  NLV from the broker — a typed-in `profiles.account_size` can't unlock
  live spread auto-trading. `MIN_AUTO_TRADE_NLV` / `accountMinimumBlock`
  in `supabase/functions/_shared/risk_gate.ts`, checked in `evaluateRisk`
  (multi-leg spreads). **Spreads only:** it does not apply to LEAPS (the
  `ldp/` engine), single-leg entries, or manual orders.

**Stop Loss:**
- Spread mark down −50% from entry → exit immediately
- Thesis invalidated (wall breaks, regime flips, flow flips against
  position) → exit same day
- 50% of DTE consumed with no thesis progress → reassess size or close
- Enforced via StopLossCheck emotion-check UI before holding through
  the trigger

**Profit Taking:**
- +100% on the spread → sell 50% of position
- +200% on the spread → sell 75% (keep 25% running into expiry)
- Spot reaches the target king node → consider full exit
- Sell into IV expansion, not after the move completes

**DTE Discipline:**
- R/R is the objective function; DTE is the parameter you optimize for it
- No same-day / 1 DTE entries unless it's an explicit Regime A pin
  (spot inside a tight wall cluster, theta is the edge)
- No 60+ DTE without a named catalyst — vega exposure dominates the
  P/L curve
- Pick the expiration that yields the cleanest R/R math, not a fixed
  bucket

**Strike Selection:**
- Anchor strikes to king nodes — call wall, put wall, or zero-gamma flip
- Debits: net debit ≤ 40% of spread width (caps R/R at 1:1.5; pay ≤33%
  for the 1:2 target)
- Credits: net credit ≥ 60% of spread width (same R/R floor, math
  inverted)
- Estimated PoP must beat Breakeven PoP — the +EV edge is what makes
  the trade work

**Regime Awareness:**
- Regime A (spot above flip, positive net GEX): dealers long gamma →
  sell rallies + buy dips → pin / vol-suppressed. Setups: short
  premium, pin trades, breakout calls AT the call wall
- Regime B (spot below flip, negative net GEX): dealers short gamma →
  buy rallies + sell dips → trend / vol-expansion. Setups: long
  premium, breakdown puts AT the put wall, vol-expansion plays
- Mixed regime / flow contradicting GEX = transition signal, half-size
  or wait for the new regime to settle

---

## Design System

**Dark theme only.** No light mode. Never add light mode.

Palette (2026-10-02) is **tastytrade-adjacent**: neutral black /
charcoal surfaces, white type, red for losses — but a **gold** brand
accent (not red) and a softer money **green** for gains. Tokens live in
`@theme` in `src/index.css`; Tailwind's `amber-*` (brand), `green-*`
(gains) and `red-*` (losses) ramps are remapped there, so use those
classes or the tokens — never hard-code hex in components.

```
bg          #0c0c0d    card        #161618    border   #27272a
fg          #f2f2f3    subtle      #9a9aa1    muted    #5f5f68
brand/gold  #f0b44c    gain/green  #2fd17c    loss/red #e5484d
```

**Signal colors:**
- Long Put → red
- Long Call → green
- Watch → zinc/grey

**Typography** (owner, 2026-10-03 — mono numbers clashed with the copy):
one family, Inter Tight, for copy **and** numbers; numbers get tabular
(fixed-width) digits via `.font-mono-tab` (the name is historical — it
no longer sets a monospace font), so columns still line up. Monospace
(`font-mono`, JetBrains Mono) only for hashes, commit SHAs and OCC
symbols. Prefer one size scale per screen: 11px meta / eyebrows
(uppercase + tracking only for eyebrows and badges), 12px secondary,
14px body, 16px tile titles, larger only for hero numbers.

**Line height** is opened up app-wide in `@theme` (text-xs 18px, text-sm
22px). **No (i) info pop-ups for now** (removed 2026-10-02 at the
owner's request until the copy and the pop-up behavior are designed;
one exception: the entry chart's gold (i) beside each unmet buy-zone
condition, which expands its "what it needs" line inline).
`components/InfoTip.jsx` is kept but unused; don't add footnote
paragraphs back under cards either. Tax screens keep one visible line:
"All tax figures are estimates, not tax advice. Consult a tax
professional before acting on them."
**Tax rates** on `/leaps` aren't a card: the Tax profile card's 4th
slot, "Estimated tax rate", is a "View rates" link that opens the
breakdown (long / short-term, §1256 blend) in a `Modal`.
**Card notices** (tax-wait, take-gains, roll window, time stop) use the
`Notice` component in `Leaps.jsx`: bold title and body at the same size
(text-sm), plus a small X on the title row, top right (the body runs full width below) that dismisses it on this device (localStorage,
per position and per notice). A dismissed time stop returns the next day;
a roll-window warning stays dismissed until it escalates.
**Badges:** green = long-term, amber = short-term, violet = §1256 (index options, also the add-form badge); type
badges for holdings without a tax status on the card: **Cash** in
blue (`blue-*`, the $100-bill ribbon) and **Real Estate** in brick
(`orange-*`) — real estate shows its type, not long/short-term (owner,
2026-10-02). `BADGE_TONE` in `Leaps.jsx`.
**Holdings collapse:** each holding is a tap-to-expand card (summary:
name (real estate drops "• Primary home / Rental" until expanded), dates, tax badge, after-tax value with its gain on cost — "+17.8%
after tax" — and the roll-window / time-stop flag; expanded cards show
"+17.8% after tax · +25.0% before tax" under the hero value (after-tax % green, before-tax % gold; either turns red only on a loss). Tapping that line flips every card to **annualized** ("+5.9%/yr
after tax · +6.7%/yr before tax", `annualizedReturn` in `afterTax.js`:
(1 + total)^(365.25 / days) − 1); the choice is remembered on the device
(`cm:gain-mode`). Under a year the line just shows the total (no
annualizing, no extra label); cash has
no gain line).
**Bought line** (owner, 2026-10-03): under the name it reads "Bought 5
days ago" ("today" / "yesterday"; "Exercised …" for exercised stock);
tapping it (dotted underline; doesn't open the card) flips every card to
the date, "Bought Sep 28, 2026", remembered on the device
(`cm:date-mode`). `BoughtLine` in `Leaps.jsx`.
Open state is remembered on the device (`cm:holdings-open`); new
holdings open; "Expand all / Collapse all" sits by the Holdings title.
**Exit Targets rows** keep the original card format: "100% gain • 2x" /
"−35 contracts" (gold, no "Target 1" label; the runner reads "−7
contracts" too) on the left, the whole-position sell
value on the right, that sale's after-tax gain on its own row under
the sell line ("+$1,999 after taxes", green; the value itself never
gets a "+", it's a price trigger), a progress strip under each, the runner as a last row with
its after-tax gain if the trail fired today (`runnerAfterTax`; a loss
shows red "−$X loss at today's trail"). Every target's left label reads "N% gain •
Nx" — a $ target too (its value sits on the right, with the price per
share / coin under it: "$769,231 / $BTC"; options show the premium per
share). In the editor a target is "% gain", "$ per share" (crypto: "$
per $BTC") or "$ total"; per-unit entries save as the whole-position
value (× shares, coins or contracts × 100), and saved $ targets reopen
per unit. Crypto counts
keep up to 8 decimals ("−0.1625 $BTC"), shares 2. When custom targets
sell less than the whole position, a **Kept** row closes the panel
("3.0875 $BTC not in a target · 95% of position") so the rows add up. Custom
targets can add a **runner** (`leaps_positions.runner_trail_pct`,
NULL = off): the editor's Runner row (Off / On + trail %, default 30%)
runs whatever the targets don't sell on a give-back from its peak, shown
on the card like the playbook runner (`runnerPlan` with the custom sell
shares). Targets selling 100% leave nothing to run (save is refused
with the runner on). With the runner off the rest shows as Kept. No tax-math line and no Long-term line (option-price targets sell
at the same price either way). The form toggle reads "Default" /
"Custom". Titles read "RXRX • 50 contracts" / "NAUT • 3,500 shares" / "BTC • 0.5 $BTC" (crypto counts in `$TICKER`, never "coins": "sell 0.35 $BTC");
options show "$5 Call • Exp Jan 21, 2028" below, then "Bought …".

**No page zoom** (owner, 2026-10-03): viewport `maximum-scale=1,
user-scalable=no`, `html { touch-action: pan-x pan-y }` (no pinch /
double-tap zoom, scrolling unaffected), Safari `gesturestart` /
`gesturechange` cancelled in `main.jsx`, and inputs stay 16px on phones
so iOS doesn't zoom into a focused field. Charts keep their own pinch
zoom (lightweight-charts handles touches in JS).

**Mobile-first.** Max width 448px (max-w-md) centered. Bottom navigation
on mobile, sidebar on desktop. All tap targets minimum 44px.

---

## What You Can and Cannot Change

### ✅ Safe to modify
- UI copy, labels, placeholder text
- Color accents within the design system
- Adding new pages or components
- Adding new Supabase columns (additive only — never remove)
- Email template styling
- Calculator UI improvements

### ⚠️ Modify with caution — test thoroughly
- `suggest-plays` Edge Function prompt — the R/R + EV gate, regime
  classification, and king-node anchoring all live here. Test against
  3+ different ticker scenarios (Regime A pin, Regime B trend, mixed
  flow) before deploying
- `send-alerts` Edge Function — test email delivery before deploying
- `StrikePriceCalculator` math — verify against manual calculations,
  especially debit-vs-credit width caps
- Service worker (`public/sw.js`) — test PWA install on device after
  changes

### ❌ Do not touch without explicit instruction
- `enforce_signal_immutability` database trigger (and its function
  `enforce_signal_immutability_fn`)
- `compute_signal_hash` / `compute_outcome_hash` triggers (server-side
  hashing)
- `generateSignalHash` in `src/utils/hash.js` (frontend verifier — must
  match DB hash exactly)
- `generateOutcomeHash` in `LogOutcomeModal.jsx`
- RLS policies on any table — including the `*_select_public` anon
  policies and `*_select_admin` policies
- Column-level `GRANT SELECT (...) TO anon` on
  `profiles`/`signals`/`outcomes`
- The `public_record` view definition
- Pre-trade checklist items or count (10 required)
- Stop loss threshold (-50%)
- Position sizing rule (max 2% per spread / max 20% per ticker)
- The R/R ≥ 1:1.5 + EV-edge ≥ 0 server filter in suggest-plays — these
  are the two gates that keep broken-math plays from reaching the user

---

## No investment-adviser activity (owner, 2026-10-19)

"Investment adviser status needs to be removed." Cash Moves publishes the
same information to every subscriber and is a calculator for each user's own
rules; it **never trades on a user's behalf and never sizes a trade to a
user's account**. Enforced, not just stated:
- **No managed accounts:** CHECK `ldp_risk_profiles_no_managed`
  (`account_tier = 'self_directed'`) and `ldp_audit_log_no_trades` (no
  `trade` rows) — migration `20261019020000_no_trading_for_users.sql`. The
  `ldp/` engine's auto path and its tests stay; it can never run.
- **Bots and orders are owner-only:** `evaluateRisk` (`_shared/risk_gate.ts`,
  the spread bot), `bot-execute-entry` and `place-order` refuse anyone whose
  `profiles.is_admin` isn't true — they trade the platform's own broker
  account (the owner's own trading is unaffected).
- **No account-based sizing in the UI:** no "% of your account" on Leaders,
  Momentum or Past results; Suggested Plays shows max loss / max gain per
  contract instead of a contract count. Copy says "The play: …", not "Buy
  the …"; Leaders' footer reads "General information, the same for every
  subscriber — not personalized investment advice." The LEAPS bot page and
  Settings say it suggests only and never places trades.
- Hidden (feature-flagged) GEX pages — LogSignal, signal / position detail,
  PlaceOrderPanel, StrikePriceCalculator — still show the 2% sizing rule;
  revisit them before any flag turns back on.
Exit targets on a user's own holdings stay: they are the playbook defaults or
the user's own targets (a calculator). **Plan checks state facts, never
instructions** (`src/lib/holdingChecks.jsx`): Home's card is "Your plan
today"; "PLTR reached your 100% gain target · Your plan sells 7 contracts
here · +$X after taxes if sold"; verdicts Target reached / Time stop / Roll
window / Long-term soon / On plan (never Sell / Hold). Play detail shows max
risk / profit per contract, no account sizing. The hidden pages
follow too (owner, 2026-10-19: "Remove the items"): Position detail has no
account card, PlaceOrderPanel no "% of account at risk", the calculator no
Account Size / max-trade field or "% of account" tag, the Wheel watchlist no
20% per-ticker cap, and Log a Move's checklist item reads "I can afford to
lose the full amount at risk" (still 10 items, same key). The 2% / 20% rules
remain only as the owner's own bot limits in `risk_gate.ts` and in the Learn
articles. Counsel still has to confirm.

## Market intelligence first (owner, 2026-10-19)

"LEAPS are advanced and I don't want to shill risky trades — it should be
more about the leaders, their momentum, the market and risks signaled by
government, geopolitical and economic news and alerts." → "LEAPS can be the
advanced section, ship all of it." The product leads with **the stocks, the
market and the risks**; option plays are an opt-in **Advanced** view.
- **Advanced toggle** — Settings → Advanced ("Options (LEAPS) shown /
  hidden", off by default, saved on the device: `src/hooks/useAdvanced.js`,
  `cm:advanced`). Off: Leaders rows read "+88% past year · 28% above its
  200-day" (⚠ when a red flag), the open row shows **Risks to watch**, tiles
  Past year / 200-day trend / Off its high / Volatility, no option card,
  exits card, Past results or what-if; the badge reads "Leader" (never
  "Buy"); the entry chart's eyebrow reads "Chart" and the Leaders panel drops
  its option record line. On: everything as before.
- **Risk flags** (`src/utils/riskFlags.js`, `npm run riskflags:check`):
  earnings within 14 days (red ≤ 3 days, from `earnings_calendar`), stretched
  ≥ 35% above the 200-day (red ≥ 60%), commodity-driven groups
  (`COMMODITY_GROUPS`: Oil, Refiners, Gold miners …), 10%+ off the 20-day
  high, 3+ leaders in one group. Facts only, no buy / sell / hold wording.
- **The market card** (`components/MarketCard.jsx`, top of Charts; owner,
  2026-10-19 "enhance it with links"): a one-line strip (verdict dot · S&P vs
  200-day · leaders · VIX · next release) that opens into the card
  (`cm:market-open`, closed by default). Every part links: S&P → the SPY
  chart, VIX → the ^VIX chart (index charts show no star / Leaders panel;
  `leaps-entry` and `price-history` accept `^`), Leaders → `?leaders=all`,
  group chips → `?group=Oil` (ConfluenceLeaders filters every ranked leader
  to that group, with a removable chip), Breadth → an inline trend + what it
  means, release rows → the release name and its period on two lines (`splitTitle`),
  what it is, and the agency's official schedule. Trend
  lines: `market_pulse.spy_spark` / `vix_spark` (63 closes) and `spy_streak`
  (closes on this side of the 200-day), breadth / leader lines from stored
  rows. The headline: S&P 500
  vs its 200-day ("Uptrend" / "Above a flat 200-day" / "Downtrend"), breadth
  (share of the universe above its 200-day), leader count and weekly change,
  VIX and its 5-day change, where the leaders are (groups), and **Coming up**
  (next 10 days of `econ_events`). Data: **`market_pulse`** (one row per
  close, written by `rank-confluence.mjs` via `marketPulse()` in
  `src/utils/marketPulse.js`, `npm run marketpulse:check`; authenticated
  SELECT, service-role write).
- **Economic calendar** — **`econ_events`** (kind fomc / cpi / jobs / ppi /
  jolts / gdp / pce × date, time ET, title, source): `scripts/econ-calendar.mjs`
  in `.github/workflows/econ-calendar.yml` (weekdays 20:17 UTC, before the
  ranking) fetches the Fed FOMC page and the BLS / BEA ICS schedules and
  parses them with `src/utils/econCalendar.js` (`npm run econcalendar:check`).
  Each source independent; never typed in by hand. BEA's ICS is UTC —
  stored in ET. **bls.gov refuses GitHub runners (403)**: CPI / jobs / PPI /
  JOLTS come from FRED's release dates when the free **`FRED_API_KEY`**
  Actions secret is set (fred.stlouisfed.org/docs/api/api_key.html), else
  they're missing. Fed meetings collapse to one row (the Wednesday); a
  source that answers drops its upcoming rows it no longer lists.
- **Earnings for every stock** — `bot-seed-earnings-finnhub` takes
  `{ all: true }` (one Finnhub calendar call for the whole market, batch
  upsert); `bot-seed-data.yml` sends `{ lookahead_days: 45, all: true }`.
- **Alerts** (`sendAlerts` in `rank-confluence.mjs`, full mode, users with
  alerts on; one per user × kind × ticker × date): `confluence_top_buy`
  (**new leader** — "New leader: VLO (#2) — …", a favorite or holding), **`leader_lost`** (dropped off),
  **`market_trend`** (S&P crossed its 200-day — everyone), **`econ_tomorrow`**
  (a release or Fed decision on the next weekday — everyone),
  **`earnings_soon`** (a tracked stock reports within 3 days). Bell labels in
  `NotificationCenter` (market / economy alerts open Charts). Email copy:
  "General information … not personalized investment advice."
- **Cash-flow quality on Leaders** (owner, 2026-10-19: "strong cash flowing
  companies … ETFs and oil too" → 2026-10-20 "Filter: only passers listed",
  oil "test first"). A leader is ranked only when its latest 10-K (SEC XBRL
  companyfacts, point in time) shows FCF > 0, FCF ≥ 5% of revenue, net debt ≤ 3
  years of FCF, diluted shares up ≤ 5% a year; oil groups (Oil, Refiners, Oil
  services, Pipelines) use `QUALITY_OIL` (2% / 5 years / 15%); funds (USO, SPY,
  sector ETFs — `FUNDS`, `isFund`) are exempt; no SEC data = not listed. Math in
  `src/utils/quality.js` (`npm run quality:check`); the nightly ranking fetches
  SEC for every leader today or in the past year (`scripts/lib/sec.mjs`,
  backoff on throttling) → **`company_quality`** (one row per ticker, with a
  step per 10-K so the leader record only counts days whose report on file
  passed; a failed fetch reuses the stored row). The entry chart's Leaders
  panel shows it as a fifth check ("Strong cash flow · 19¢ per $1"; under the figure, every company shows "debt: 4.7 yrs of cash flow" (or "no net debt"), red when failing, no limit shown; a missed check other than debt replaces that line — owner, 2026-10-20). Test:
  `scripts/leader-quality-test.mjs` — strongest 10 quality leaders, oil rule:
  +47.9%/yr 2024 → vs SPY +19.1%, worst drop −10.6%, 3 of 4 years (variants.md).
  **Forward record:** **`basket_record`** (append-only, `row_hash` by trigger)
  logs the strongest 10 ranked leaders (≤ 4 per group) every close in full
  mode, re-picked on a month's first close (`basketToday`); no backfill.
- **News** (geopolitical / policy) is the theme notes (`theme-notes`, Claude
  + allow-listed web search), off until `THEME_NOTES_ENABLED` is set.

## Product tiers & page plan (decided 2026-10-02)

Market intelligence leads (2026-10-19, above); LEAPS is the Advanced view. Tiers:

| Tier | Includes |
|---|---|
| **Pro** ($45/mo) | LEAPS dashboard (home), Positions + Exit Targets (manual entry, later Tradier sync), Simulator, Research bot, later government alerts, LEAPS bot |
| **Elite** (price TBD) | Everything in Pro + HeatPulse + King Board (no bot trading for users — see above) |

Other revenue: Tradier referral fees. No managed accounts / auto-trading
for users (owner, 2026-10-19).

Nav (owner, 2026-10-03): **Home · Portfolio · Charts · Pulse · Taxes**
— five equal tabs; Charts is the middle tab and looks like the others
(no raised button). The mobile bar is solid (`bg-bg`, no glass) and
pinned with `fixed inset-x-0 bottom-0` — no centering transform, which
lets a fixed bar drift on iOS — and the page doesn't rubber-band
(`overscroll-behavior-y: none`). Pulse is Elite (locked teaser for Pro). Portfolio is
`/leaps` (page title "Portfolio"). The desktop rail adds LEAPS bot,
Simulator, Settings and an "Add a holding" CTA; on mobile the Simulator
and the bot are reached from Home. Research (`/reasoning`) is out of
the nav until the research bot ships (route kept). Hidden indefinitely via `src/lib/features.js` (code
kept; each flag gates the route AND every entry point to it — flip to
true to restore): Wheel + Picks, Log a Move (`/log` → `/leaps?add=1`),
signal / play detail, Flow, Leaderboard. Hidden routes redirect, never
404. Position detail returns when the Elite spread bot ships.
Learn stays for SEO, out of nav. Data: Tradier (orders, quotes,
chains) + Massive/Polygon (IV history, bars, backtests); Tastytrade
dxLink keeps feeding HeatPulse for now.

---

## Home (`/`) — the LEAPS dashboard

Built 2026-10-02; the old GEX "The Tape" (`Dashboard.jsx`) moved to
`/tape` behind `FEATURES.tape` (off). Home reads the same numbers as
Positions through **`src/hooks/useHoldings.js`** (load + every after-tax
figure; `Leaps.jsx` uses it too — change the math there, not in a page).
Top to bottom: net worth after tax / before tax (links to Positions,
investments' after-tax return under it); **Needs action**, most urgent
first — time stop (act), targets the current value has reached ("PLTR
hit 100% gain · Sell 7 contracts · +$4,971 after taxes"), runner trail
hit (only once every target has hit), roll window open, long-term within
60 days and worth waiting for, prices older than 7 days; **Next exit
targets** (closest unhit target per holding, top 3, "Needs +36% from
here"); after-tax goals reached + income after tax; quick actions (Add
holding, Update prices, Simulator). The empty "Nothing today" card has a small X; it stays closed (`cm:home-clear-closed`) until something needs action again. ROC holdings have no targets/goals
here either. Nothing on Home edits; every row links to Positions. Hits
come from the last entered price until Tradier sync lands. With no
holdings, Home shows a welcome card with "Add your first holding".

---

## Settings (`/settings`) — where users edit their LEAPS setup

Settings is the single place to edit: account name, risk profile
(answers → server recomputes the tier), tax profile, goals (LEAPS
allocation + target returns), and the exit plan (1–5 pre-tax targets
on the option + share of the position sold at each, and the runner's
trail %; "Reset to playbook" restores the defaults). One **Save** button
persists every changed section. `/leaps` shows these read-only (no
edit links; an "Add tax details" link appears only when none exist).

**Sign-in prompt:** `components/OnboardingGate.jsx` (mounted in
Layout) sends a user with no `ldp_risk_profiles` or no
`leaps_tax_profiles` row to `/leaps/onboarding?prompt=1&next=…` once
per sign-in (keyed on `user.last_sign_in_at` in localStorage, so
reloads don't re-prompt). "Skip for now" lets them in; the next
sign-in prompts again until both rows exist.

**Number fields:** use `components/NumberInput.jsx` for every money /
count input — it shows `1,000,000` while handing the parent the plain
string `"1000000"`, so parsers stay unchanged. Managed vs self-directed is
read-only for users (set by the owner after a signed managed-account
agreement; admin control not built yet). Disclosure text + version
live in `src/lib/ldpDisclosures.js` and must match the edge function.

---

## After-Tax LEAPS (`/leaps`)

Shows what LEAPS positions are worth **after tax** and the multiple
needed to hit each after-tax return goal. Math is pure and lives in
`src/utils/afterTax.js`; `npm run aftertax:check` runs the spec's
required cases (rate derivation, 7-row target table, live after-tax
value, holding period) and must pass before any edit to that file lands.

- Tax figures are **data, not code**: `tax_year_config` (federal) and
  `state_tax_rates` (state). Each January, add a new year's rows from
  the IRS inflation-adjustment Rev. Proc. and state revenue
  departments, then flip `is_current`. NIIT thresholds ($200k single /
  HoH, $250k MFJ, $125k MFS) are statutory and do not inflate.
- Rates are combined marginal: federal LTCG or ordinary + NIIT + state,
  with brackets picked at income **plus** the projected gain.
- State component is the **effective** rate on the gain slice, derived
  from the stored schedule + `ltcg_exclusion_pct` + `ltcg_applies_to`
  (never a single flat number — WA's gain-only tax above its deduction
  and partial exclusions depend on the gain size). Federal + NIIT stay
  marginal.
- Long-term = sold on or after anniversary + 1 day. Days until
  long-term = (anniversary + 1) − today. A Feb 29 purchase anniversaries
  on Feb 28, so it goes long-term Mar 1 (tested).
- `leaps_positions.instrument_type`: `equity_option` (normal holding
  period), `index_option_1256` (SPX/XSP/NDX/RUT/VIX… — §1256 60% LT /
  40% ST at any holding period, no countdown; ETF options like SPY are
  NOT §1256), `stock`.
- Exercise (`exercise_leaps_position()` RPC, atomic, security invoker)
  closes the call (`close_reason='exercised'`) and opens a `stock` row:
  basis = premium + strike × shares, `purchase_date` = exercise date,
  `exercised_from_id` → the call. The option's clock never carries
  forward. Mirrors `exerciseCall()` in `afterTax.js` — keep in sync.
- **Puerto Rico** is a residency option (`state_tax_rates` row `PR`,
  `federal_exempt = true`). Bona fide PR residents exclude post-move
  gains from federal tax (IRC §933), so federal + NIIT are 0 and only
  PR tax applies. `leaps_tax_profiles.pr_act60_rate` holds an Act 60
  decree rate (0 = decree by 2026-12-31, 0.04 = 2027+, NULL = none),
  which replaces the PR schedule. Both `afterTax.js` and `ldp/tax.py`
  honor it. The PR row is `confidence = 'low'` (15% LTCG rate and MFJ
  upper thresholds not re-verified); pre-move appreciation staying
  federally taxable is shown as a caveat, not modeled. UI says
  "Residency", not "State".
- **Per-position Exit Targets** (`leaps_positions.exit_targets`, jsonb,
  NULL = use the account ladder from Settings): up to 5 user-set
  targets `{kind: 'pct'|'usd', value, sell}` — `pct` = gain on basis
  (1.0 = +100%), `usd` = whole-position value, `sell` = share sold
  (0–1, may total < 1; the rest is held). `customExitTargets()` in
  `afterTax.js` shows proceeds, tax and after-tax dollars per sale
  (rate at that sale's realized gain, each sale taxed on its own).
  The add form has "Save & add another" for entering many positions.
- The add form starts with **Options / Shares**. Options take contracts,
  call/put, a required expiration (after the purchase date) and an
  optional strike. §1256 is never asked: it's detected from the ticker
  (`suggestInstrumentType`, SPX/XSP/NDX/RUT/VIX…) and shown as a badge. Cost & value can be entered **per share** (default;
  options = premium × 100 × contracts) or as **totals**; only totals are
  stored (`cost_basis`, `current_value`).
- **No LEAPS basis / allocation.** Each position is independent; the
  portfolio is the sum of the open positions (total cost, value,
  after-tax value). **No portfolio target table on the page**
  (owner, 2026-10-02). Each holding has its own after-tax goal,
  `leaps_positions.goal_pct` (fraction of cost; NULL = the default in
  Settings → Goals, `leaps_tax_profiles.selected_target_pct`), set in the
  holding editor's **After-tax goal** section: one % field (no hint; an
  empty field fills with the default when the editor opens or on blur,
  and saving the untouched default stores NULL so it keeps following
  Settings), the line
  "+$1,800 after taxes" (amount in green) / "Needs 1.37x long-term" / "Needs 1.42x
  short-term" (one per row), and a
  "Show all targets" tap that expands the full 50%–20% table on that
  holding's cost (tap a row to pick it; §1256 shows its 60/40 column).
  The card's goal bar uses the holding's goal — "30% after-tax goal ·
  now 1.25x" / "Needs 1.37x long-term · 1.42x short-term". No goal on
  ROC holdings.
  `leaps_tax_profiles.leaps_allocation_pct` / `portfolio_size` are no
  longer read by `/leaps` (columns kept; Settings no longer shows the
  allocation field).
- **Holding types** (2026-10-02): `leaps_positions.instrument_type` also
  takes `crypto` (ticker = coin, quantity in `shares`, taxed like stock,
  exit plan applies), `cash` (`name`, cost_basis = current_value =
  balance, `details.apy` / `account_kind`) and `real_estate` (`name`,
  cost_basis = purchase price + improvements, `details.kind` primary |
  rental, `mortgage`, `selling_cost_pct`, `depreciation`,
  `exclusion_eligible`). `ticker` is nullable for cash / real estate.
  Math in `afterTax.js`: `cashAfterTax` (interest at the ordinary rate;
  T-bills skip state tax), `cashYieldComparison`, `realEstateAfterTax`
  (6% selling costs default, §121 $250k / $500k MFJ exclusion for a
  primary home lived in 2 of 5 years, rental depreciation recaptured at
  ≤25% + NIIT + state, rest at LT rates; after-tax equity nets the
  mortgage). The Portfolio card leads with **after-tax net worth**
  (investments + cash + real-estate equity) when cash or property
  exist, with **Before tax** in gold beside it (two equal columns, same label row
  and number size) (investments at
  current value + cash balances + property value − mortgage) and, only after
  tapping the Before tax number, a line under both: "−$X tax & selling
  costs if everything sold today" ("tax"
  alone without property); cost / gain / return and the target table cover investments
  only. **Yield comparisons live in the editor, not on the page**
  (owner, 2026-10-02): the Cash editor's "Compare after tax" section
  compares savings / money market / T-bills / CD on the balance entered,
  and the Income editor's compares the income categories on the value
  entered (`YieldCompare`), both at the user's after-tax rate — categories only, no named
  products (named partners wait on counsel); rates are user-entered,
  prefilled with example rates (`cm:cash-yield-apys`).
- **Retirement accounts are an account, not a holding type** (owner,
  2026-10-03: "the 6 we have now are sufficient"). Options, Shares,
  Income, Crypto and Cash carry `leaps_positions.account_type`
  (`ACCOUNT_TYPES`: taxable — default — / traditional / roth / hsa,
  labelled **Taxable · Traditional IRA · Roth IRA · HSA** (owner: those
  are the labels; 401(k) / 403(b) and Roth 401(k) ride along in the hint);
  the add form's **Account** row, 2 × 2; real estate is always taxable). The tax
  follows the account, not the asset: **traditional** (401(k) / 403(b) /
  traditional or SEP IRA) — nothing taxed inside (sales, dividends,
  interest); after tax = value × (1 − federal − state ordinary rate), as
  if withdrawn today, no NIIT (CPA override → its ordinary total); its
  cost went in pre-tax, so `after_tax_basis` = cost × (1 − rate) and the
  card's after-tax % uses it; the 10% before-59½ penalty shows in the tax
  detail line, never taken off. **Roth / HSA** — tax-free. No long /
  short-term countdown, wait-for-long-term notices or capital-gains
  netting for any of them; badges read Traditional IRA / Roth IRA / HSA (teal).
  `accountRates` (the rate resolver per account), `shelteredPosition`,
  `withdrawalRate` in `afterTax.js`; `useHoldings` runs every holding
  on its account's rates (goals, exit targets, runner, payouts too).
  Taxes and the Simulator cover taxable holdings only.
- **Cars and debts** (owner, 2026-10-03) aren't holdings: Settings →
  **Net worth** has two optional totals, `leaps_tax_profiles.other_assets`
  (cars, etc.) and `other_debts` (cards, student / car / personal loans;
  mortgages stay on the property). Both count in net worth (debts
  subtract) on Portfolio and Home (`others.after` / `others.before` in
  `useHoldings`); the Total card lists only the parts the user has.
- **Rank** (owner, 2026-10-03; **free**; named "Rank", not "Peers" — owner): the Total card has two pages,
  Totals and Rank (title "Your rank", eyebrow "vs. US households") — swipe it sideways or tap one of the **two dots above
  "N holdings"** (top right; owner chose dots over pills), remembered in
  `cm:totals-view`. Peers shows net worth **before tax** against
  US households from the Federal Reserve's **Survey of Consumer Finances
  2022** (summary-extract microdata, CPI-U adjusted). The tables are
  **data built by a script, never typed in**: `scraper/build_net_worth_benchmarks.py`
  (run by `.github/workflows/net-worth-benchmarks.yml` — federalreserve.gov
  and api.bls.gov aren't reachable from the dev sandbox) writes
  `src/data/netWorthBenchmarks.json`: weighted percentiles (1–99, 99.5,
  99.9) for all households and by age band, couple / single, homeowner,
  income band (SCF INCCAT cut points), education, race / ethnicity and
  single women / men, each also within the age band when the sample has
  ≥ 100 households. Re-run it (workflow_dispatch) to refresh the CPI
  month; bump it when the SCF 2025 data ships. The public SCF has no
  geography — no state / region comparison. Headline = the user's age
  band (from `leaps_tax_profiles.birth_date`, full date — owner); rows
  for all households, couple / single (filing status: joint or separate
  = couple), homeowners (a primary home among holdings), similar income,
  and only when shared: single women / men (singles only — owner),
  education, race / ethnicity (`sex`, `race_ethnicity`, `education`
  columns, Settings → **About you**, each "Prefer not to say" = NULL).
  These live on `leaps_tax_profiles` (own-row RLS, no anon policy) —
  never on `profiles`, which has public read policies. The similar-income row names its band ("Income $104K–$173K") and every
  row's median reads "Median net worth" (owner asked: it read as income). Each
  row also shows the weighted **average** (`mean` per group in the JSON) and,
  beside "Top N%", the percentile ("96th percentile", rounded down). Ranks read "Top
  18%" in the top half, "30th percentile" below the median. Math in
  `src/utils/peers.js` (`peerComparisons`; `npm run peers:check`), card in
  `components/PeersView.jsx`. **Layout** (owner, 2026-10-03: "simplify the
  copy, state of the art"): the rank is the hero (text-5xl green) with
  "96th percentile · households under 35" under it, the percentile bar,
  two tiles (your net worth, the group's average), then one row per
  comparison — short name ("Singles · under 35"), rank, a slim bar with
  the user's dot, "Median $12K · Avg $109K" — and a one-line source.
  **Share** (owner, 2026-10-03; `components/PeersShare.jsx`): "Share your
  rank" opens a Modal with a 1080² canvas card (wordmark, the rank, who
  it's against, up to three rows, the SCF source) → `navigator.share`
  with the PNG when the browser allows files, else a download. The
  dollar figure is **off by default** ("Include my net worth" switch).
  **State row** (owner, 2026-10-03): the SCF has no geography, so the
  user's residency (`leaps_tax_profiles.state_code`) is compared against
  Census **SIPP 2023** (reference year 2022) households in that state —
  `scraper/build_state_net_worth.py` (Census API, THNETWORTH for the
  December reference person, WPFINWGT, by state and age band ≥ 100
  households, CPI-U adjusted) run by `.github/workflows/state-net-worth.yml`
  → `src/data/stateNetWorth.json`; `stateComparison` in `peers.js` adds
  the row after "All US households", tagged CENSUS (SIPP undercounts the
  wealthiest, so it's a separate source, named in the footer). No PR row.
  **Needs the `CENSUS_API_KEY` Actions secret** (free:
  api.census.gov/data/key_signup.html) — the SIPP endpoint refuses keyless
  requests; until it's set the job fails with that message and the card
  shows no state row.
- **Dividend income.** The add form's 6th type, **Income** (Options ·
  Shares · Income / Crypto · Cash · Real estate), is a `stock` row with
  the income type and a required yield; a stock row with a yield or ROC
  reopens as Income, and plain Shares no longer ask for a yield. It can carry
  `details.dividend_yield` (fraction) + `dividend_kind` (`INCOME_KINDS`:
  qualified → LT rate; ordinary → ordinary rate; reit → ordinary
  federal × 0.8 (§199A) + NIIT + state; muni → state only; treasury →
  federal + NIIT, no state; roc → 0 now, `deferred_tax` at the LT rate
  because return of capital lowers basis and is taxed at sale; a CPA
  override uses the ordinary total, never for roc). ROC cards show
  Payouts / Tax now / Tax at sale; the income comparison ranks ROC on
  `after_tax_yield_at_sale` so a deferral never reads as tax-free. The
  kind is user-picked, never inferred from the ticker (an issuer's ROC
  status depends on its earnings & profits each year). **No exit plan on
  ROC holdings** (owner, 2026-10-02): STRC-style preferreds trade near
  par, so the card hides Exit Targets / runner / tax-wait notices and
  the form hides the Exit Targets section (saves `exit_targets` NULL).
  `dividendAfterTax` / `incomeYieldComparison` in `afterTax.js`. The
  card shows dividends / yr, after tax / yr and after-tax yield; the
  Portfolio card adds an "Income after tax" row (cash interest +
  dividends). The income comparison lists categories (dividend ETF,
  REIT, covered-call, muni, Treasury fund, BTC preferred), marked
  "prices can move" — categories only, user-entered yields.
- **Payouts received** (owner, 2026-10-03). Income holdings count what
  they've paid since purchase: `details.payouts_received` (optional,
  the 1099 total, Income editor's "Payouts received so far"), else an
  estimate = yield × today's value × years held (shown "Received
  (est.)"). The gain line is price change + payouts (after tax: sale
  proceeds after tax + payouts after their tax − cost). Taxed kinds
  keep basis at cost (card: Received / Tax paid / Kept). **ROC lowers
  basis by the payouts** (floor 0; ROC past cost is a gain when paid),
  so the sale gain, sale tax and after-tax value use the lowered basis
  (card: Received / Cost basis now / Tax if sold). Portfolio and Home
  after-tax return add payouts after tax; net worth doesn't (the cash
  already went wherever it went). `incomeHoldingReturn`, `payoutsSoFar`,
  `rocAdjustedBasis` in `afterTax.js`; the Simulator starts ROC
  holdings from the lowered basis.
- Per-position values are never netted; the portfolio card shows a
  netted figure labeled as an estimate.
- Every tax figure in the UI is labeled an estimate with a
  consult-a-professional note. Keep it that way.

---

## Charts (`/charts`), LEAPS bot (`/bot`), Taxes (`/taxes`)

Built 2026-10-03; all three read `useHoldings` like Home and Portfolio.
- **Charts** (owner, 2026-10-03) = **price charts of the stocks where
  the app suggests a LEAPS trade**, the trade drawn on the chart. **No
  GEX plays here — they live on Pulse** (owner). Groups, ideas first:
  **Search** (owner, 2026-10-03): the header's Search opens the same
  `TickerDrawer` as Pulse (with `feedLabels={false}` — no "real-time /
  15-min delayed" labels, since Charts reads daily prices for every
  ticker; the 11 sector ETFs first, then the app's ticker list, the
  user's Tracking list, and "Use XYZ" for any other symbol). Any ticker
  gets a chart with the drawing tools; a ticker that already has an idea
  or holding call opens that item. Other searches show as **Searched**
  ("No suggested trade"), the last 8 kept on this device
  (`cm:chart-recent`, Clear). `price-history` maps share classes to
  Yahoo's form (BRK.B → BRK-B).
  **List rows** (owner, 2026-10-03) are cards: ticker + verdict badge,
  what happened ("Hit 100% gain"), the instruction ("Sell 7 contracts ·
  +$2,982 after taxes"), then actions — "Show on chart" (also a tap on
  the row; scrolls up to the chart, "On the chart" when shown) and
  "Open in Portfolio" for holdings (`/leaps?open=<id>`: expands that
  holding and scrolls to it; Home's Needs action / Next exit targets and
  the LEAPS bot's checks link the same way) or "Entry chart" for ideas
  and searches.
  **LEAPS ideas** — buys from the **`suggest-leaps`** edge function, and
  LEAPS bot suggestions (`ldp_audit_log` kind `suggestion`, last 30
  days, newest per ticker, skipped where an idea covers the ticker;
  strike from the OCC `payload.contract`); **Your holdings** — today's
  sell / roll / exit calls (`dailyDecisions`; options show strike +
  break-even, shares / crypto your cost + the target's price per unit).
  **Market data is Yahoo** (owner, 2026-10-03 — the Polygon/Massive
  subscription was cancelled): `supabase/functions/_shared/yahoo.ts`
  (`yahooBars` via /v8 chart, `yahooOptions` via /v7 options with the
  cookie + crumb bootstrap shared across parallel callers, `callDelta`
  Black-Scholes since Yahoo gives IV but no greeks). **`suggest-leaps`**
  (`verify_jwt`, Yahoo, 30-min in-instance cache, market-wide) mirrors the
  LDP core sleeve — keep it in sync with `ldp/scoring.py`,
  `ldp/contracts.py` and `ldp/config.py`: the 11 SPDR sector ETFs scored
  on 3m / 6m / 12m return + 12m relative strength vs SPY (0.20 / 0.30 /
  0.30 / 0.20, min-max normalised), below the 200-day average = not
  eligible, top 3; for each, the call clearing DTE ≥ 540, delta
  0.70–0.80, vol rank ≤ 70, spread ≤ 10% of mid, OI ≥ 100, closest to
  730 DTE → delta 0.75 → tightest spread. Delta is Black-Scholes from
  each contract's Yahoo IV (4% rate, no dividends). **Vol rank is the 20-day
  historical-vol rank over a year of closes**, a stand-in for the
  engine's IV rank (`iv_history` doesn't cover the sector ETFs). No pick
  → a "Watch" row with the reason. The card shows strike, break-even
  (strike + mid), cost per contract (mid × 100). Suggestions only;
  nothing is ordered. Prices: the **`price-history`** edge function
  (`verify_jwt`; Yahoo OHLC + volume: **1D = 5-minute and 1W = 30-minute
  candles** (times as ET wall clock read as UTC, 2-min cache; 1D change is
  vs the previous close), 1M–2Y daily, **5Y weekly, All monthly**
  (Yahoo `max`); `crypto: true` prices
  the coin in USD; 15-min cache, no table). **The chart is TradingView
  Lightweight Charts** (`lightweight-charts`, Apache-2.0). Its on-chart logo is
  **off** (owner); the licence then requires the attribution notice
  (kept in `PriceChart.jsx`) and a visible link to tradingview.com — the
  "Open-source licenses" line at the bottom of Settings (owner: no
  credit on /charts). Don't remove that line while the logo is off) in
  `components/PriceChart.jsx`: **candlesticks only** (owner — no line
  chart, no toggle), volume band, magnet crosshair driving the quote
  header's OHLC / volume and the **% gain / loss from the start of the
  range to the candle under the finger** (owner; 1D measures from the
  previous close; "since Apr 3, 2025" while scrubbing), the trade's levels as dashed price
  lines with axis tags (autoscale widened so every level stays in view —
  except 1D / 1W, where it would flatten the candles),
  pinch / drag to zoom and pan; colors read from the theme tokens at
  runtime. Pass it a stable `levels` array (memoized) or it rebuilds on
  every hover. **Drawing tools** (owner, 2026-10-03), a row under the
  ranges: **Measure** — tap a candle for pin A, another for B (each snaps
  to that candle's high or low, whichever is nearer the tap; with both
  set, a tap moves the nearer pin; **drag a pin** to move it — a press
  within 24px grabs it, the chart's pan / zoom is held off until release,
  and it snaps to each candle's high or low as it moves; the readout's
  ‹ › step a pin one candle, same side, never crossing the other —
  `stepPin`); the readout shows % and $ change,
  both dates and prices, and trading days / calendar days (candles on
  1D / 1W, weeks on 5Y, months on All). **Auto** — the biggest swing in
  view (largest % rise from a low to a later high, or fall from a high
  to a later low; ties → most recent) becomes the pins, Fib on.
  **Fibonacci** (toolbar order Measure · Fibonacci · Auto, only Auto has an icon — owner, 2026-10-03) — retracements 0 / 23.6 / 38.2 / 50 / 61.8 / 78.6 / 100% back
  from B toward A, extensions 127.2 / 161.8 / 261.8% past B (green on an
  up swing, red on a down swing; 50 and 61.8 in gold), as price lines
  with axis tags and a list under the chart; the scale fits the
  retracements and 127.2%. Labels say which end a level hangs from
  (owner, 2026-10-03 — B read as A): axis tags "Fib 0% · B" … "Fib 100%
  · A" and "Ext 127.2%", and the list splits into "Pullback from B
  toward A" and "Targets past B" (the trading convention: retracements
  measure the pullback from B, extensions run past B as multiples of
  A→B). **X** clears. Pins + Fib are saved **on this
  device only**, per ticker (`cm:chart-tools:TICKER`); pins land on the
  nearest candle of any range (by calendar day across intraday / daily)
  and show "Your pins are outside this range" when they don't fit. Pins
  and Fib draw on the live chart (markers, a line series, price lines),
  so zoom survives a new pin. Math is pure in `src/utils/chartTools.js`
  (`snapPin`, `placePins`, `measure`, `fibLevels`, `autoSwing`);
  `npm run charttools:check` must pass before changing it. **Full
  screen** (owner, 2026-10-03): the violet maximize button at the end of
  the OHLC line opens the chart over the whole screen (ranges, tools and
  readout stay; the trade card hides; Esc or the minimize button closes).
  The axis price tag is a price line at the **latest close** — the
  library's own last-value tag followed the last candle in view, so a
  panned-back chart showed an old price. `components/LineChart.jsx` (plain SVG) is kept for the
  hidden holding charts. **Holding
  charts are hidden for now** (owner); `leaps_position_marks` (one value
  per holding per day, SECURITY DEFINER trigger on `leaps_positions`,
  SELECT own) keeps collecting history for when they return.
- **LEAPS entry chart** (`/charts/entry/:ticker`, "Entry chart" on the
  Charts card; owner, 2026-10-03). Data: the **`leaps-entry`** edge function
  (`verify_jwt`; 5 years of Yahoo daily bars, stored `iv_history.iv_30d`
  with values outside 2%–300% dropped, and today's ATM IV from the
  expiry nearest 30 days out; 15-min cache). The math is
  `src/utils/indicators.js` (`entryModel`; `npm run indicators:check`),
  run in the browser so thresholds apply live. `components/EntryChart.jsx`
  draws one chart with stacked panes: candles + 200 SMA (bold, green
  while its 20-day slope is up, red while down) + 50 SMA + weekly 50 EMA
  (no look-ahead), golden / death crosses, buy triangles, lighter MACD
  confirmation dots, buy-zone shading; then % from the 200 (±band), RSI 14
  (30 / level / 70), MACD 12-26-9, IV Rank 252 (cutoff line), IV vs HV20.
  Panes toggle (`cm:entry-panes`) — the chip rows are labelled groups
  ("Panels", "On price"; `ToggleGroup` in `LeapsEntry.jsx`): on = violet
  tint + check, off = neutral outline + plus, so an off chip reads as
  "add", never as disabled. **Buy zone** = every condition on the
  same day: within ±band of the 200, 200 rising, 50 > 200, RSI below the
  level within the lookback and up today, IV Rank below the cutoff.
  MACD cross up within 5 days = optional confirmation. **Next entry**
  (owner, 2026-10-03): each unmet condition gets a gold (i) after its
  label; tapping it shows what it still needs in gold under the label
  (hidden until tapped, owner) (`entryGaps` in `indicators.js`: "Fall 3.2% to
  $381.40 or lower", "Needs a dip below 40", "Needs to drop 7 points",
  "4.4% below — needs to cross above", "Still falling — needs to turn
  up"), and a NO shows the entry price zone (the ±band around the
  200-day) under the headline. Thresholds (band,
  RSI level, IV Rank cutoff, lookback) are inputs saved on the device
  (`cm:entry-params`). **IV Rank falls back to the 20-day HV rank** until
  200 of the last 252 days have real IV (labelled "HV rank stand-in").
  Backtest: one trade per cluster (a signal counts when none fired in
  the previous 20 trading days), stock returns after 63 / 126 / 252 days,
  win rate and average per horizon — stock, not option, returns.
- **Confluence** (owner, 2026-10-03: lows should line up with the suite;
  confluence across panels; history should inform entries). Math in
  `src/utils/confluence.js` (`npm run confluence:check`), always on the
  **daily** signals: the score = how many of five fired within the last
  **5 trading days** (look-back only, today included) — buy zone (all 5
  conditions), Bravo bull ◆, Echo bull, Tango bull, MACD cross up. It sits
  **beside** the YES / NO (advised, owner agreed — YES / NO stays the rule
  and drives alerts): a "Confluence · last 5 days — N of 5" block in the
  status card with the five chips and this setup's record on this ticker
  ("This setup: 7× in 5 years · 50% near a low · 12M +31% avg, 83% win";
  under 5 exact matches it falls back to every setup with at least today's
  score and says so; one signal alone isn't a setup). **Swing lows /
  highs** (lowest low / highest high 10 bars either side) are hindsight:
  they only grade history (a setup is "at a low" with a swing low within
  ±5 bars), never feed the live score. Setups = each cluster of
  score ≥ 2 bars counts every distinct combination once, at its first bar.
  Chart: a **Confluence** pane (0–5 bars, 3+ in violet / 4+ green, daily
  only; panes key `cm:entry-panes:v3`) and a **Swing lows** price layer
  (violet dots under lows, grey over highs). Backtest → **Confluence**:
  every combination, how often it sat at a low, 3M / 6M / 12M averages;
  plus the **agreement window** comparison (±3 / ±5 / ±10 days, all graded
  on the same ±5 so a wider window can't win by being wider). Single-ticker
  history is small — the card flags "few cases". Colour token
  `--color-confluence` (hex — the chart canvas needs it). **The Bravo
  band is gone** (owner: not needed); the suite card's Bravo row jumps to
  the latest Bravo diamond.
- **Two-sided confluence + the nightly ranking** (owner, 2026-10-03:
  "identify lows (buy entries) and extended highs (exits)"). Confluence
  has a **sell** side too: Extended (RSI ≥ 70, or % above the 200-day in
  the top 10% of its last year), Bravo bear ◆, Echo / Tango bear, MACD
  cross down — graded against swing **highs** (a sell "wins" when the stock
  fell). The status card shows Buy · lows and Sell · extended highs; the
  Confluence pane diverges (buy up, sell down); the backtest has a Buy /
  Sell switch. **Ranking:** `scripts/rank-confluence.mjs` in
  `.github/workflows/confluence-rank.yml` (21:40 UTC weekdays = full;
  dispatch defaults to rank-only; a push to a feature branch touching it
  re-ranks without alerts) runs the same `src/utils/` math on 5 years of
  Yahoo bars for every ticker in `CHART_TICKERS` (~564), pools every
  ticker's setups per side and combination (`confluence_pool`), blends
  each ticker's own record of today's combination toward the pool
  (`blendedEstimate`: (n·own + 10·pool) / (n + 10)) and ranks
  (`confluence_ranks`, one row per side × ticker, rank NULL = not
  eligible): **buy** = score ≥ 2, 200-day rising; **sell** = score ≥ 2;
  most signals first, then buy-zone conditions, then the fresher signal,
  then the blended history **as a tiebreaker only** (owner, 2026-10-04:
  the universe replay's walk-forward test found "history says yes"
  trades did no better than "history says no" — +40% vs +52% avg on the
  targets exit — so history no longer gates or sorts the ranking).
  Both tables are shared market data (authenticated SELECT, service-role
  write). Charts opens with **Confluence leaders** (Buy · lows / Sell ·
  highs, Top 10 / Yours = Tracking + holdings; rows open the entry chart).
  **Every row carries a verdict** (owner, 2026-10-04: "it's not telling me
  how to enter"): buy **ENTER** (buy zone YES + 2+ signals + 200-day
  rising — the only combination the rules call an entry; ENTER rows rank
  first), **WAIT** (names each missing buy-zone condition, e.g. "IV Rank
  74, needs < 35"), **WATCH** (200-day falling, unranked); sell
  **EXTENDED** / **TURNING**. ENTER rows show the call the replay would
  price (0.75Δ, ~730 DTE, Black-Scholes on 60-day vol — an estimate, not
  a quote), its cost per contract and % of `profiles.account_size`, and
  the structure stop (last confirmed swing low under the close).
  **Momentum beside the verdict** (owner, 2026-10-04: AMCR showed a buy
  zone YES next to a Bravo bear — not a contradiction: the buy zone is a
  dip-buying model and fires while short-term momentum is still down):
  `confluence_ranks.momentum` = 'up' when Bravo's regime is bull at the
  close, else 'down'; ENTER rows read "ENTER · early" / "ENTER · confirmed"
  with a one-line explanation, the entry chart's status card says the same
  under YES, and the Signal suite's "Sell" tile is labelled "Momentum" while
  the buy zone is YES (nobody without a position has anything to sell).
  The cautious entry is a replay rule, `zoneConfirmed` (zone YES and Bravo
  regime bull) — measured against the plain zone on Signal record, never
  assumed better (the Hardening confirmation test cost more than it saved).
  **Plain words** (owner, 2026-10-04: "a novice user may find this
  confusing"): the row answers three questions — what to do, what it
  costs, when you're wrong — and nothing else above the fold. Badges read
  **BUY SETUP · EARLY / CONFIRMED**, **NOT YET**, **NOT IN AN UPTREND**;
  sell **STRETCHED** / **LOSING STEAM**. A BUY SETUP row: "Buy the Oct
  2028 $76 call — about $1,200 per contract · 1.6% of your account" (one
  rounded figure; no per-share price or delta on the row) and "Exit if it
  closes below $78.15". NOT YET rows: "Waiting on one thing: options are
  too expensive right now" (`PLAIN` in `ConfluenceLeaders.jsx` maps each
  blocker key to words; indicator names stay on the entry chart). The
  history line is one **Track record** sentence with the win rate first —
  "when these signals lined up before, the stock was higher 6 months
  later 64% of the time, averaging +11% · 768 past cases, only 2 on L.
  These are share-price moves; this call would move about 5× as much, up
  or down." (leverage at entry = delta × share price / premium, from the
  row's own trade; owner, 2026-10-05: "stock return, not the option's"
  wasn't precise). **Context** (owner, 2026-10-05: "is the universe average
  helpful? median? vs its sector?" — JBL's any-day 6M record was 80% up /
  +23%, so a bare 66% / +11% read as an edge when it wasn't): the pool
  carries per horizon the median (`med_*`, "the typical result"), the bad
  quarter (`badq_*`: 25th percentile for buys, 75th for sells — "one case
  in four lost more than 6%") and the share that beat the S&P 500 over the
  same window (`beat_*`, from SPY closes aligned per ticker; `market` in
  `confluenceModel`), plus one **baseline row per side**, `combo =
  '__any_day__'` (every ticker, every day — `baselineStats`). The row's
  sentence compares against it: "higher 66% of the time — about the same
  as any random day (61%)" (better / worse beyond ±8 points). Rank rows
  copy the pool's `est_med_* / est_badq_* / est_beat_*` unblended (a
  median of 2 own cases says nothing). Market, not sector: it removes the
  bull-market inflation without a sector table. — "only" under 5 own cases, "Thin
  record: too few past cases to trust" under 30 pool cases. The stop is
  capped at the 40-bar low so a stock that has run far never reads a 30%
  stop as the plan, and never tighter than the buy zone's floor (5% under
  the 200-day — on a dip buy the 40-bar low is the dip itself; under the
  band the setup is gone). When the stop is within 3% of the
  close the row says so ("— only 0.6% away; this entry sits at the bottom
  edge of the buy zone") and, among BUY SETUP rows, more room to the stop
  ranks first (owner, 2026-10-05). No account-size warning (owner: not that).
  **On this stock itself** (owner, 2026-10-05: "that information is not
  clear whatsoever in the play card" — UNH's card showed the pattern's
  record while the rule on UNH had lost 3 of 4 and sat in a −51% open
  trade): BUY SETUP rows lead with the ticker's own replay of the rule
  (`ownRecord` → `confluence_ranks.own_record`: buy zone → targets and the
  2-signal version — fired N times, M of K made money, avg on the call, the
  open entry, big rallies caught vs missed and how many were missed while
  holding a losing entry). Amber, with "X's own history disagrees with the
  pattern's record below", when the own trades lost while the pool's win
  rate is ≥ 55%.
  **NOT NOW** (owner, 2026-10-05: UNH ranked #1 while the rule's own June
  entry on UNH sat at −51% — "either adjust the signals or don't present
  it"): the rule is met today but it is already losing on this ticker —
  an open entry on the rule (or on the 2-signal version) below −30%
  (`HOLD_OPEN_LOSS`), or the ticker's own record of the rule negative →
  verdict `hold`, `hold_reason` on the row ("The rule is met, but the Jun
  2026 entry on this rule is still −51%"), no trade line, ranked after
  NOT YET. Not averaging into a loser; unrelated to the pattern's pooled
  history. **Order** among BUY SETUP rows: more signals, then momentum up
  before early, then the ticker's own record (room to the stop is shown,
  no longer sorted on — it ranked post-crash setups first). **Replay stats
  count every trade, open ones at their mark** (`tradeStats`; owner,
  2026-10-05: closed-only stats showed 2026 at a 100% win rate because
  winners close at target 1 while losers sit open until the time stop).
  Computed nightly in `scripts/lib/verdict.mjs` → `confluence_ranks.verdict
  / blockers / trade / stop_price / stop_date / momentum / est_win_3m`;
  the entry card falls back to the pool's record ("across 564 tickers:
  312×") when the ticker has < 5 cases. **Alerts** (full mode, users with
  entry alerts on): a Tracking / holding ticker entering the buy top 10
  (`confluence_top_buy`) or a holding entering the sell top 10
  (`confluence_top_sell`) → an alerts row (bell) + one email per user via
  **Resend — a placeholder**: skipped (logged) until the `RESEND_API_KEY`
  Actions secret and a verified `RESEND_FROM` (Actions variable, default
  `Cash Moves <alerts@cashmoves.io>`) exist. No push from this job yet.
- **Triple ◆, reclaim zone, plan card, context badge, event stats** (owner,
  2026-10-05; nothing here changes a live rule until it passes the
  walk-forward ablation). **Triple event** = Bravo, Echo and Tango all
  turning bullish (or all bearish) within 2 bars — Bravo = `bullOn` (the B
  diamond), Echo / Tango = their line crossing zero (their rail-cross
  signals are cooldown-gated and so rare that "all three within 2 bars"
  never met on them); `tripleEvents(suite, within)` in `signalSuite.js`,
  once per cluster, on the bar the third arrives. Drawn as a bigger diamond
  with a **3** inside (blue bull under the candle, red bear above) plus a
  **vertical band through every pane** (`VerticalBands` in
  `components/chartBands.js`, attached to the first series of each pane);
  computed on daily and weekly bars, both statuses under the ticker in the
  header (`TripleChips`; weekly bars are now always fetched —
  `weeklyData` — and the Signal suite reuses them on Weekly). **Visual
  grammar** (owner): blue = bull, red = bear (`--color-suite-bear` is now
  red, `#f2545b`, not pink), every shape labelled (B, 3, E / T / B). **Reclaim
  zone** = Bravo's basis ± ½ ATR(200) (`bravo.zoneLow` / `zoneHigh`, also
  on the day-mapped suite), shaded on price (`ZoneFill`) with a live header
  label "Zone 133.87–137.87 · above · reclaim 137.87". Layers `triple` and
  `zone` default on (`cm:entry-layers:v3`). **Plan card** (auto, under the
  Signal suite; `reclaimPlan` in `src/utils/plan.js`, `npm run plan:check`):
  trigger = weekly close above the weekly zone high, invalidation = weekly
  close below its low, targets = the next weekly upper band and the prior
  daily swing highs above price (two, ≥ 3% apart), % to each and reward :
  risk against the invalidation; when price is > 15% above the zone it says
  the plan applies on a pullback. **Context badge** in the status card
  (`trendQuality`, `TREND_GATE`): "Trend pullback" when the drawdown from
  the 252-bar high ≤ 25% and the 200-day has risen ≥ 60 bars, else
  "Recovery setup — higher risk". **Event stats** (`EventStatsCard`): the
  `replay_event_stats(rule, ticker)` SQL function reads `replay_trades`
  (latest run with rows for the rule) — count, stock up 6M later, call
  trade won, median 3 / 6 / 12M stock return vs the random-entry control
  (`fwd_*` / `rand_*` columns, filled per trade by the universe job) for
  the ticker and the universe. `triple` is a replay entry rule (`ENTRY_RULES`,
  "a test, not a live rule"), in `PREREG_RULES`, and listed on Signal
  record and the Replay card; its rows appear after the next universe run.
- **Replay + Signal record** (owner, 2026-10-03: NOW +84% — "how can the
  app suggest this trade and signal the exit?"; advised: it can't be
  guaranteed without look-ahead, so measure it honestly). `src/utils/replay.js`
  (`npm run replay:check`, which also proves no look-ahead: each day's
  signals equal a model built on the bars up to that day) walks a ticker
  day by day: entry rules **Confluence** (buy score reaching 2, 200-day
  rising), **Buy zone** (turns YES), **Bravo ◆** (200-day rising),
  **Recovery** (owner, 2026-10-04: buy score reaching 2 while the 200-day
  is falling and the close is above the 50-day — the first universe run
  showed the trend rule refusing 985 of 1,451 +30% rallies, NOW's Jun 2026
  +84% among them; a test, not a suggestion); a signal
  at a close buys the next open; the call is ~730 DTE at 0.75 delta,
  **priced with Black-Scholes** from trailing 60-day vol (floor 15%), 2%
  slippage per fill — estimates, not quotes. Exits: **Targets** (the exit
  playbook: 70% at +100%, 15% at +200%, runner on a 30% trail once both
  hit), **Signals** (all out on 2+ sell signals), **Both** (targets first;
  after target 1, 2+ sell signals close the rest); time stop at 6 months
  left; no hard stop. Big moves (swing low → +30% within 126 bars) are
  found with hindsight only to grade: caught = a signal from 10 bars before
  the low to the half-way bar; misses say why (200-day falling / no or one
  signal / late / already holding). The entry chart's **Replay** card runs
  it live (rules saved in `cm:replay-rules`; rows jump the chart).
  **First universe results (2026-10-03, 545 tickers):** Confluence →
  Targets 1,424 trades, 61% win, +37% avg; → Both 66% win, +40% avg,
  +93% median; sell-signal-only exits lose (−1% to −2%, 20–30 days);
  big moves caught 22%, kept 67% of each; puts (spreads on 2+ sell
  signals) lose: 29% win, −9% avg, a third lost half — **not suggested**.
  **Puts** (owner, 2026-10-03: "have we considered puts?" — advised: test
  before suggesting; long-dated puts fight the drift, so the test is
  **put debit spreads under the spread rules**): `replayPutSpreads` —
  entry = the sell score reaching 2 (`BEAR_RULES`: 200-day falling / any
  trend), ~90 DTE, long put at the money, short put one expected move
  lower (S·σ·√T), debit ≤ 40% of width or skipped, +100% sell half, +200%
  another quarter, −50% out, 2+ buy signals = thesis flip → out, out at 21
  DTE (`PUT_MODEL`). Graded against big drops (swing high → −20% within
  63 bars, `bigDrops` / `gradeDrops`). Shown as a Puts strip on the
  Replay card and a Puts card on Signal record. **Nothing suggests a put
  yet** — the LEAPS bot stays long only; bear trades would sit with the
  spread rules if the test holds up.
  **Stats count open trades at their mark** (2026-10-05; before that,
  closed-only — see NOT NOW above): `tradeStats` returns `open` beside
  `closed`; win rate / average / median / lost-half include the open book.
  **Universe:** `scripts/replay-universe.mjs` in
  `.github/workflows/replay-universe.yml` (Saturdays, dispatch, branch
  pushes touching it) replays every ticker, pools trades per rule pair,
  catch rate + miss reasons, the 60 biggest misses, **walk-forward** (each
  confluence trade judged only by setups whose 6M result was known before
  its signal, own blended toward the pool) and by-year → one `replay_runs`
  row (authenticated SELECT, service-role write); `/charts/record` (Signal
  record, linked from the leaders card and the Replay card) shows the
  latest. Both Actions jobs fetch bars through `scripts/lib/marketData.mjs`:
  Yahoo with the cookie + crumb session (runners get 429 without it), else
  the `leaps-entry` edge function with the service-role key.
- **Pre-registered test plan** (2026-10-05, after an adversarial review
  of the engine): `docs/signal-engine/preregistration.md` fixes, before
  the code exists, what is measured (strategy minus matched controls —
  SPY LEAPS same dates, 200 random-entry replications, monthly DCA — at
  the calibrated implied-vol premium, open trades marked, date-clustered
  bootstrap CIs, two periods P1 2022–23 / P2 2024→), what counts as
  **edge / no edge / inconclusive**, and the consequences of each. The
  verdict is not read until the IV proxy is in. A positive result
  justifies buying delisted-inclusive data; it never changes a live rule
  by itself. Every variant tried goes in `docs/signal-engine/variants.md`.
  Don't edit the rule after results exist — append a dated section.
  **Built 2026-10-05 (weeks 1–2 of the plan):** `src/utils/controls.js`
  (`npm run controls:check`) — SPY-same-date paired control, random
  entries per month (seeded, 200 reps), monthly DCA, cluster bootstrap by
  signal month (one- and two-sample), periods, market buckets by SPY over
  each trade's own hold, IV proxy `premium × (0.3·RV60 + 0.7·RV252)` with
  `calibratePremium` (median IV/proxy over real-IV rows), slippage tiers by
  60-day dollar volume (2/4/7%), trailing-12-month dividend yield from
  Yahoo's chart `events=div` (`dividendsByTicker` in `marketData.mjs`),
  and `verdict()` = the recorded rule. `replay.js` gained `oneTrade` /
  `replayFromEntries` (pricing hooks `volAt` / `sticky` / `slipAt` /
  `yieldAt`, `allowOverlap` for controls), Black-Scholes with a dividend
  yield, and the **`setup`** entry rule (zone YES + 2 signals + rising =
  BUY SETUP as shown; the test's primary rule). `scripts/lib/prereg.mjs`
  runs it inside the universe job: premium grid 1.0–1.3 + calibrated,
  rules setup / zone / confluence, SPY + DCA at every premium, random reps
  at the calibrated premium for `setup`, results in
  `replay_runs.summary.prereg`, one row per trade at the calibrated premium
  in **`replay_trades`** (+ `replay_trades.csv` workflow artifact, 90 days).
  Signal record shows it first (`PreregCard`: verdict, P1 / P2 / all,
  completed-only toggle, premium sensitivity with 1.0 marked optimistic,
  market buckets). **`iv-quotes.yml`** (weekdays 22:10 UTC,
  `scripts/collect-iv-quotes.mjs`) writes the 30-day ATM IV to
  `iv_history` (source `yahoo`) and the ~0.75Δ ~2-year call's bid / ask /
  mid / IV / delta / OI to **`leaps_quotes`** for the whole universe.
  Verdict is `inconclusive` until the premium calibrates (≥ 30 real-IV
  samples) — read nothing into the numbers before then.
- **Tastytrade market data for LEAPS** (owner, 2026-10-06: "use Tastytrade
  for LEAPS data"). (1) **`market-metrics`** edge function (service-role
  only; `.github/workflows/market-metrics.yml`, weekdays 22:30 UTC, after
  iv-quotes) pulls Tastytrade `/market-metrics` for the chart universe +
  SPY / QQQ / IWM / DIA / sector ETFs → **`market_metrics`** (IV index,
  IV rank / percentile as 0–100, IV 5-day change, HV 30 / 60 / 90, IV−HV,
  beta, liquidity rating, next earnings date + time, next dividend, market
  cap, P/E; authenticated SELECT) and writes the IV index to `iv_history`
  (source `tastytrade`, replacing the Yahoo scrape's row for the day).
  `leaps-entry` returns `metrics`; the entry chart's status card shows a
  Tastytrade row under the conditions (context, not a condition).
  `suggest-leaps` uses the broker's IV rank as the vol rank when it is
  < 7 days old (`vol_rank_source` per pick: `tastytrade_iv_rank` /
  `hv20_1y`). (2) **LEAPS streaming:** suggest-leaps upserts its picked
  contracts into **`leaps_watch`** (OCC key; sources `suggest` / `index`);
  the dxlink-worker (`src/leaps.ts`) reads `leaps_watch` (last 14 days)
  plus every open `leaps_positions` option holding, resolves each to its
  dxFeed streamer symbol through the ticker's nested chain (constructed
  `.TICKERyymmddC150` fallback) and subscribes Quote / Greeks / Summary /
  Trade, refreshed every 30 min. Quotes land in `dxlink_quotes` with
  underlying / expiration / strike / type; suggest-leaps attaches the
  latest row as `contract.live` and Charts shows "bid / ask (live)" (≤ 20
  min old, else the age). Redistribution of broker data to other users is
  an open question for counsel — fine on the owner's own screen.
- **Charts tabs** (owner, 2026-10-07: "so the user doesn't have to scroll
  for eternity"): a tab bar pinned under the header (sticky, below the safe
  area) — **Momentum** (`MomentumList`) · **Pullbacks** (`ConfluenceLeaders`,
  renamed from "Confluence leaders"; its side switch reads "Buy · dips" /
  "Sell · stretched") · **Ideas & holdings** (the chart, LEAPS ideas, your
  holdings, searched tickers). One section shows at a time; the choice is
  remembered on the device (`cm:charts-tab`, default Momentum); picking a
  ticker in Search switches to Ideas & holdings. Older notes below still say
  "Confluence leaders" for the Pullbacks card. Pullbacks has an opt-in
  **3+ signals** chip on the buy side (`cm:pullbacks-3plus`; filters
  `score >= 3`, 2 stays the rule — the record difference is small: 3M 64%
  vs 62% higher, gone by 6M). A solid strip under the phone status bar
  (`Layout.jsx`, `env(safe-area-inset-top)`, z-40) keeps scrolled content
  out from behind the clock on every page.
- **Entry chart, Robinhood-style** (owner, 2026-10-16: "the chart should
  have the capabilities of Robinhood … bar lengths can be toggled and the
  dates on the x axis are detailed"). **Candle size** Daily · Weekly ·
  Monthly (labelled); **range buttons** 1M · 3M · 6M · YTD · 1Y · 2Y · 5Y ·
  Max (`RANGES` / `rangeStart` in `EntryChart.jsx`, `range` prop,
  `cm:entry-range`, default 1Y; pinch / drag still zoom); the header shows
  the change over the range ("+1.53% past 3M", "since Jul 28, 2025" while
  scrubbing) above the bar's date and day / week / month change; **volume
  bars** along the bottom fifth of the price pane; **dates**: axis ticks
  "2026" / "Oct" / "Oct 14" (`tickMarkFormatter`), the crosshair tag "Tue,
  Oct 14, 2026" / "Week of Oct 13, 2026" / "October 2026"
  (`localization.timeFormatter`), and the date rows under each pane add
  each week's first day under ~5 months. Copy: a stock failing the Leaders
  rule reads **"NOT YET"** / "Not yet a leader" — never "NOT A LEADER"
  (owner). **Then all four gaps** (owner, 2026-10-16: "Yes all 4"):
  **intraday candles** — Candle size 5 min · 15 min · 1 hour · Day · Week ·
  Month (`CANDLES` in `LeapsEntry.jsx`, `cm:entry-candle`; intraday from
  `price-history` with its new optional `interval` — 5m / 15m / 30m up to
  `1mo`, 60m up to `2y`; each size opens on its range: 5 min → 1D, 15 min
  → 1W, 1 hour → 1M, Day → 1Y, Week → 5Y, Month → Max). Intraday `t` is
  unix seconds of ET wall clock read as UTC: `msOf` / `dayParts` /
  `INTRADAY_TF` in `EntryChart.jsx` handle both kinds (axis "10:30 AM",
  crosshair "Tue, Oct 14 · 10:35 AM", date rows label each day and hours
  under ~2 days), `weekKey` in `indicators.js` accepts seconds (copies
  synced); intraday drops the daily-only panes; "% vs 200-bar". **Line /
  Candles** toggle (`style` prop, `cm:entry-style`; the line is green / red
  by the move over the bars loaded). **Measure · Fibonacci · Auto** on the
  entry chart (`pins` / `fib` / `picking` / `onPick` props drawn on the live
  chart; tap to pin, ‹ › step, no drag; Auto finds the biggest swing in the
  selected range; saved per ticker in `cm:chart-tools:TICKER`, shared with
  the Charts price chart). **Fibonacci on the entry chart is drawn TradingView-style**
  (owner, 2026-10-16: "the fib line needs to be restyled"; the axis tags
  covered the candles and spilled into the header): `FibLevels` in
  `components/chartBands.js` — thin lines from point A to the right edge
  (extensions dashed), faint bands between retracements, the 50–61.8%
  pocket in gold, labels "61.8%  144.76" at the right end on a dark backing
  above the candles, all clipped to the price pane's plot area. **Live price** — during US hours (Mon–Fri
  9:30–16:05 ET, holidays not modelled) today's 5-minute bars are refetched
  every minute and folded into today's daily candle; intraday candles
  refresh every minute too; the header reads "Live · 10:42 AM ET" (no
  data-source caveat — owner: the Fly worker / Massive feed replace Yahoo
  later). **Controls under the chart** (owner, 2026-10-16: "how TradingView
  has the date range and interval toggle a row below the chart"): one row
  right under the chart — ranges 1D … Max (scrolls sideways, the picked one
  kept in view), the interval menu (`IntervalMenu`: 5m · 15m · 1h · D · W ·
  M, opens upward) and a candles / line icon; the drawing tools and Panels
  chips sit under that row. The card opens with the price header, then the
  chart. The row lives **inside the price pane, under its dates and above the
  indicator panels** (`priceFooter` on `EntryChart`, `FOOTER_H`; the price
  pane grows by its height and volume stays above it — owner, 2026-10-16:
  below the panels "is a problem"); with no panels it follows the chart.
  The same row (`controlsRow`) sits under the **full-screen** chart
  (`FullPane` `footer`; owner, 2026-10-16: "why can't I toggle daily /
  weekly / monthly from within the chart without exiting?").
  **Weekly / monthly bars** (owner, 2026-10-16: INTC's "weekly" candles were
  Mar 1 → Jun 1): Yahoo's `range=max` quietly returns 3-month bars for a
  long history, so `yahooChart` sends an explicit `period1=0&period2=now`
  for 'max'. **Date rows** label every month that fits (quarter months
  first, ≥ 44px apart) at any zoom, and week starts under ~13 months.
- **Back on the entry chart** (owner, 2026-10-28: back from a chart opened on Stopped believing landed on Leaders). The header arrow goes back one page in the app (`navigate(-1)` when `history.state.idx > 0`), so it returns to whatever opened the chart — Leaders, Stopped believing, Leader record, Portfolio, the market card. Opened fresh (a shared link, a notification, a reload) it falls back to `/charts`. Searching another ticker from the chart replaces the entry, so Back still returns to where you started.
- **20-bar average + rejection levels** (owner, 2026-10-28: "can all charts show 20 MA along the 200 and 50" / "an indicator that shows all price rejection levels"). The entry chart (every ticker's chart) draws a **20-bar SMA** (thin, `--color-ma20` sky, legend "20") on every candle size, computed in `EntryChart.jsx` from the bars shown. **Rejection levels** (`src/utils/rejections.js`, `npm run rejections:check`): levels from confirmed swing highs / lows (5 bars either side), merged when within ½ ATR(14) **of that bar** (never under 0.4% of price; a level is at most one tolerance wide — per-bar since 2026-10-28: today's ATR on a stock that doubled merged years of an old base into one "18×" floor), each counting the bars that **turned** there (the high / low of 2 bars either side) with a ≥ 30% wick and a close back away; 2+ rejections, **counted inside the selected range** (1M … Max; owner, 2026-10-28: "the number of times depends on the chart window selected" — `from` = the range's first bar, earlier bars only warm up the ATR; redrawn on every range tap); the chart draws only the **nearest 3 ceilings and 3 floors within 35% of the last close** (`nearestLevels`), each line starting at its first rejection. Red "Ceiling 154.95 · 10×" above the last close, green "Floor" below; dashed at 2, solid at 3+, drawn with the Fibonacci primitive (no axis tags). Toggle under the chart, "On price → Rejection levels", on by default (`cm:entry-rejections`). Facts about past prices, no forecast. The Charts price chart (`PriceChart.jsx`, hidden behind `chartsExtras`) has no averages and was left as is.
- **Value levels** (owner, 2026-12-02: "I need to know what these fundamental levels for every stock"; "the charts and plumbing already exist"). The entry chart (every ticker's chart) shows the prices a company's own numbers put under the stock: **15× and 10× free cash flow per share, book value per share, the 52-week low**. Named "value levels", never "floors" — "Floor" is a rejection level. Math is pure in `src/utils/valueLevels.js` (`companyFundamentals`, `applySplits`, `yearLow`, `valueLevels`, `valueRatios`, `valueChecks`, `ownRange`, thresholds in `VALUE` / `OWN`; `npm run valuelevels:check`), on the same SEC XBRL companyfacts record and free-cash-flow definition as `quality.js` (operating cash flow − |capex|, latest 10-K, point in time; its SEC readers mirror `quality.js` and are deliberately not imported from it — touching `quality.js` re-ranks production Leaders from a feature branch — so keep the two in step). Everything is as of the latest fiscal year end; shares = that year's diluted weighted average (an older year's count is never used). **Data:** the **`value-levels`** edge function (`verify_jwt`; any ticker on demand, 12-hour in-instance cache, no table) fetches the SEC record, runs **generated copies** of `valueLevels.js` and `quality.js` in `_shared/` (edit `src/utils/`, then `npm run indicators:sync`) and restates the share count for splits after the report was filed (`yahooSplits` in `_shared/yahoo.ts`; `splits_checked: false` when Yahoo doesn't answer). `src/hooks/useValueLevels.js` keeps the answer on the device 12 hours (`cm:value-levels:v2:TICKER`). **Chart:** layer `value` on `EntryChart` (`valueLevels` prop, drawn by its own effect so a late answer or a live tick never rebuilds the chart) — gold dashed lines across the chart, the 52-week low dotted, labels at the right end ("15× cash flow 78.00"), drawn with the Fibonacci primitive; a level outside the price scale isn't in view. Toggle "On price → Value levels", on by default (`cm:entry-value-levels`). **Card:** `components/ValueLevels.jsx` under the Leaders / Loser panel — headline "At or under N of M levels" / "Above all M levels" (at = close ≤ the cash-flow level, ≤ 1.2× book, within 5% of the low; a gold dot, never green / red), each level's price and "price is 18% above", a stock-pay line when stock pay is ≥ 10% of free cash flow ("After it, $4.30 a share: 15× = …" — the lines themselves use plain free cash flow, the owner's formula), then **Company checks**: free cash flow positive (latest year and 3-year average), above its level 3 years ago and positive in 3 of 4 years, debt under 1.5× equity (negative equity fails), profit backed by cash (≥ 80¢ of free cash flow per $1 of profit). **Banks and insurers** (detected from the record: `Deposits`, `InterestExpenseDeposits` or `PremiumsEarnedNet` tags) get book value and the low only, with two checks (profitable, equity positive). Funds, non-SEC filers and indexes: the 52-week low only. **Against its own history** (owner, 2026-12-02: "What about industry sector standard to see how far variances are known to stretch" → advised: a fixed 15× fits no industry; the stock's own range first, the sector comparison as a later build — owner: "Yes"). `ownRange(f, bars)` / `shareAbove`, thresholds in `OWN`: each daily close over the per-share figure in the annual report **on file that day** (`history`, one row per 10-K with the day it was first filed and its share count restated for later splits; free cash flow for companies, book value for banks and insurers) → the multiple's 5th / 50th / 95th percentile over the chart's 5 years of daily bars (the raw extremes are one day, and a thin-cash-flow year makes the top one meaningless), shown only with a year or more of days that have a multiple, a positive figure today, and a checked split history (`splitsChecked` — the first probe run, without Yahoo, read NOW's pre-split reports at $10.68 a share against $2.63 after; `yahooSplits` reads 10 years so every report behind the 5 years of prices is covered; the card says so when splits couldn't be checked). The card's section "Against its own history · since Feb 2023": Today ("18× cash flow · lower than 78% of days"), High end / Typical / Low end each as the multiple and the price it makes on today's figure, and the line "9 days in 10 sat between the low and high end" (plus the share of days with no multiple when ≥ 5%). The three prices also draw on the chart, fainter and finely dashed ("Own low 14× cash flow 61.20"). **Reimagined** (owner, 2026-12-04: "it needs to be reimagined" — the list pill was dropped): the section is a headline ("Cheaper than 99% of days" / "Pricier than …" / "… every day since Feb 2023"), "Now 8.9× cash flow · usually 35×", one log-scale range bar (light band = the 5th–95th percentile, a tick at typical, a gold dot for today) and three columns under it — Cheapest end / Typical / Priciest end, each the multiple, the price on today's figure and the move from today's price. Older years use the figures as last restated, with the original filing date. Descriptive only: five years is a couple of market regimes and a stock can set a new low multiple. **Against its group** (owner, same day: "Build it"). `peerRow` / `peerRange`, thresholds in `PEER`: the same multiple across the stocks that trade with it. The group is `themeOf` (`themes.js`, the industry fund a ticker's last 120 daily moves track — the Leaders grouping; co-movement, not an official sector code; no group = no section). **`value_peers`** (ticker PK: `grp`, `kind`, `pfcf`, `pb`, `fcf_negative`, `close`, `fiscal_end`, `as_of`; authenticated SELECT, service-role write; migration `20261202233000_value_peers.sql`) is written by `scripts/value-peers.mjs` in `.github/workflows/value-peers.yml` (weekdays 22:50 UTC; dispatch and branch pushes default to a dry run): every non-fund universe ticker's bars → group + close, fundamentals **from the `value-levels` edge function** (so a peer's multiple is built exactly like the card's own, splits included; tickers whose split history couldn't be checked get no row), then `peerRow`. A night with rows for under half the universe writes nothing. `useValuePeers` reads the ticker's row, then its group's rows (ignored when older than 10 days). The card's section "Against its group · Chips • AI": Today ("20× cash flow · higher than 53% of the group"), Upper quarter / Typical / Lower quarter (25th / 50th / 75th percentile — groups are a few dozen names) each as the multiple and the price it makes on this stock's own cash flow (banks and insurers: price-to-book against the group's banks), and "Half of the N stocks in this group sit between the lower and upper quarter; M more have no cash flow multiple". Shown only with 6+ peers that have a multiple; the stock itself is left out of its group's figures. Only the group's typical multiple draws on the chart ("Group typical 19× cash flow 98.80"). A whole group can be expensive or cheap together — this says where a stock sits among its peers, not whether the group is priced right. **With Fibonacci** (owner, 2026-12-04: "an overlay filter of the fib levels to analyze with the value levels" → both): where a Fib level (retracement or extension) and a value line sit within 3% of each other (`fibValueMatches` in `src/utils/fibValue.js`, each value line keeps its closest Fib level; `npm run fibvalue:check`) the chart draws one bright solid gold line at the midpoint ("Fib 61.8% + 15× cash flow 139.10") and lists the pairs under the Fibonacci list ("Lines up with a value level · within 3%", with how far apart). **View → Fib + value only** (`cm:entry-clean`, `clean` prop on `EntryChart`): candles with only the Fibonacci and value lines — no panels, averages, volume, cross markers or rejection levels; value lines show while it is on even with their own toggle off. **Cash per share** (owner, 2026-12-04: "If a stock is pre revenue then what?" → add it): when the latest year's free cash flow isn't positive there are no cash-flow levels, so a "Cash per share" line takes their place — cash and equivalents plus short-term investments on the latest balance sheet (10-Q or 10-K, so it moves every quarter; `cashPosition` in `valueLevels.js`, reading `fade.js` — now a generated `_shared` copy too), over the latest cover share count (`dei:EntityCommonStockSharesOutstanding`; one filed over 200 days before the balance sheet is dropped for the annual count — QS stopped tagging it in 2022; restated for splits after it), with "… used in the latest quarter" per share under it on the card. A profitable company gets no cash line (its cash is inside its cash-flow levels). **Data guards** (2026-12-04, from the first full run): free cash flow needs capital spending on file for that year — none = unknown (no cash-flow or cash lines, cash-flow checks "no data", the card says why), never operating cash flow passed off as free cash flow; oil and REIT capex tags are read (`PaymentsToAcquireOilAndGasPropertyAndEquipment`, `PaymentsToExploreAndDevelopOilAndGasProperties`, `PaymentsToDevelopRealEstateAssets` …; COP still tags its own, so it reads unknown); a diluted share count a thousand times under or over the company's cover count (MCD's 2025 10-K: 716.8; PKG's: 89,213M) is dropped for that 10-K's cover count. `quality.js` has neither guard yet. **Capex, more tags** (2026-12-04, from the CMCSA probe): Verizon's `PaymentsToAcquireOtherProductiveAssets` is read as capex, and software / intangibles reported apart from equipment (`PaymentsToAcquireIntangibleAssets`, `PaymentsToDevelopSoftware`, `PaymentsForSoftware`) are subtracted too when under half of capex (`CAPEX_EXTRA_MAX`; bigger = a one-off such as spectrum) — Comcast's 2025 free cash flow drops from $21.9B to $19.2B, the way Comcast itself counts it. **Debt at the fiscal year end only** (2026-12-04: CMCSA read $0 debt, KO an old balance): total debt is the first of `DebtAndCapitalLeaseObligations` / `LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities` / `LongTermDebt` dated at that year end (`balanceAt`, 10-K, ±7 days), else noncurrent (`LongTermDebtNoncurrent` / `LongTermDebtAndCapitalLeaseObligations`) + current (`DebtCurrent` / `LongTermDebtCurrent` / …); nothing on file for the year = unknown and the debt check reads "no data", never $0. CMCSA $98.9B (1.02× equity), KO $43.9B, XOM $43.5B. **Changed since the report** (owner, 2026-12-04: GPN's levels came from the 2025 10-K, the year before it bought Worldpay → "Yes"): `companyFundamentals` keeps `since` — the cover share count filed with the 10-K against the latest cover, and debt at the fiscal year end against the latest quarter-end (`latestDebt`, 10-Q or 10-K) — both cover counts restated for splits in `applySplits`. `changeSinceReport` (`SINCE`: shares ±8%, debt ±25%) flags it: the Value levels card shows an amber note under its header ("The company has changed since this report — Since its 2025 annual report it has 9% more shares (265M as of Nov 5, 2026) … treat them as rough until the next annual report comes out", `SinceReport` in `ValueLevels.jsx`) and the value list row a chip "Changed since its last report · shares +9%" (`value_peers.since` jsonb, migration `20261204210000_value_peers_since.sql`). The device cache key moved to `cm:value-levels:v3`. **Spin-offs and split-off businesses** (owner, 2026-12-04, from APTV: its 2025 10-K still holds EDS, spun off Apr 1 2026 → "Yes add that"): `disposalSince` (`DISPOSAL`) flags `since.disposal` — `spinoff` when a filing after the 10-K tags `StockholdersEquityNoteSpinoffTransaction` ≥ 5% of the year-end equity, `discontinued` when a later filing reports `DisposalGroupIncludingDiscontinuedOperationRevenue` ≥ 5% of annual revenue (prorated to its period) that the 10-K didn't already have. Either alone trips `changeSinceReport`; the card adds "spun off part of its business" / "split off part of its business to sell or spin off" and "Its cash flow and book value in that report include the part that is gone."; the list chip reads "spin-off" / "business split off" (`value_peers.since.disposal`). The share comparison's base is the weighted diluted count the levels divide by (the 10-K's cover count already held GPN's Worldpay shares), else the cover count. The reason line names what moved (merger or stock sale / buybacks / new borrowing / paying down debt). **What the price expects + card first** (owner, 2026-12-04: "Some expectations can't be met" → "Yes but that card needs to be prioritized"): the Value levels card is the first card on the entry chart (above the Leaders / Loser panel) and, under its headline, says the yearly free-cash-flow growth today's multiple needs — "Cash flow has to grow 24% a year for 10 years just to hold this price · For a 10% a year return: grow 37% a year" — assuming it trades at 25× cash flow in 10 years (`impliedGrowth` / `PRICED` in `valueLevels.js`; `PricedFor` in `ValueLevels.jsx`). Arithmetic on one stated assumption, never a forecast. **How often companies managed it** (owner, 2026-12-04: "can we calculate probability from this card?" → "Yes"): under it, the share of past company stretches in the same free-cash-flow size group (under $100M / $100M–$1B / $1B–$10B / $10B+) that grew free cash flow at least that fast a year, over 5 and 10 years ("8 in 100 · over 5 years"). `src/data/growthBaseRates.json` — 101 quantiles of yearly growth between 2-year averages per metric (free cash flow, sales) × horizon × size — is built by `scripts/growth-base-rates.mjs` from SEC's bulk `companyfacts.zip` (every filer since ~2009, delisted ones included; stretches cut short because a company stopped filing are counted apart, not in the rates) in `.github/workflows/growth-base-rates.yml` (branch pushes and dispatch; commits the JSON to the branch it ran on). `sizeGroup` / `baseRate` in `valueLevels.js`. A base rate for companies like it, not this company's chance. **Plain line labels + "What these lines mean"** (owner, 2026-12-04: "Own low 4.0× cash flow" wasn't clear → relabel and a pop-up, "Yes"): the own-history lines read "5-yr cheapest vs cash flow" / "5-yr typical vs cash flow" / "5-yr priciest vs cash flow" ("vs book" for banks and insurers; the years the range covers), the group's "Peers' typical vs cash flow"; the multiple moved into the pop-up. A gold "(i) What these lines mean" button under the chart's toggles (and "Lines" in the full-screen header) opens `components/ValueLinesHelp.jsx`: one card per line on the chart, highest first — what it is in a sentence with this stock's numbers, then "The price is 6% below it" — and the not-a-prediction line. The second exception to "no (i) pop-ups" (owner asked). `Modal` gained a `z` prop (above the full-screen chart) and scrolls past 85vh. **The value list** (`/charts/value`, "Under value levels", linked under Leaders; owner, 2026-12-04: "a new master list that pushes stocks trading below their value levels"): every universe stock whose close is at or under a company level — 10× / 15× cash flow, near book value (≤ 1.2×), or cash per share; the 52-week low alone never lists a stock. `value_peers` carries it (migration `20261204170000_value_peers_levels.sql`: `levels` jsonb, `at_levels`, `low52`, `cps`, `checks_met` / `checks_n`, `spark`), written by the same nightly job. Order (`valueList` in `src/utils/valueList.js`, `npm run valuelist:check`): share of company checks met first — a stock can be cheap because the business is failing — then how many levels, then how far under the deepest. Filters All · Passes every check · Burning cash (`cm:value-list-filter`). Rows: ticker, price, group, one amber chip per level with how far under ("Under 10× cash flow −12%"), "3 of 4 company checks met" (green when all), a 3-month sparkline; tap → the entry chart. Covers the ~540 tracked tickers, not the whole market. No alerts from it yet. **Each check named on the row** (owner, 2026-12-04: "1 of 4 company checks but what are the checks"): under the count, "✓ Debt · ✗ Cash flow · ✗ Growing · – Backed by cash" (green met, red not met, grey – = not enough reports yet; `checkMarks` / `CHECK_NAMES` in `valueList.js`; `value_peers.checks` jsonb [{ key, ok }], migration `20261204200000_value_peers_checks.sql`) and one footer line defining the four. **Opened from the Value list** (`?from=value` on the row links; owner, same day: the Leaders card "isn't relevant"): the entry chart leaves out the Leaders panel, so the Value levels card leads (a Breaking stock still shows its Loser rules). **Defaults** (owner, 2026-12-04): opens on Passes every check (`cm:value-list-filter:v2`); banks and insurers (`kind = 'financial'`) sit only on their own **Banks** chip — they often trade near book. **Far above value levels** (owner, same day: "companies that are overvalued with likelihood of reversal should be pushed too" → facts list now, a test before any reversal wording): the page's Under · Far above switch (`cm:value-list-side`). A company with positive free cash flow is listed with 2+ of three facts (`ABOVE` / `aboveFacts` / `aboveList` in `valueList.js`): its price-to-free-cash-flow is in the highest 5% of its own past 5 years (`value_peers.own_above` = 1 − `shareAbove`, `own_high` = its 95th-percentile multiple), higher than 90% of its group (`grp_above`, 6+ peers, itself left out), or 40×+ (migration `20261204190000_value_peers_above.sql`). Red-tinted chips, no reversal or sell wording; footer: "Expensive stocks can keep rising for a long time." **The test:** `scripts/value-above-test.mjs` (`.github/workflows/value-above-test.yml`, dispatch only, prints) — every company month end over 5 years, point-in-time multiples from the edge function's report history, forward 3 / 6 / 12M stock returns against the same month's median, by fact and by year. Survivors only. **Result (2026-12-04, variants.md): no reversal** — flagged stocks beat the same month's median (+2.3% at 6M, +3.6% at 12M; all three facts +8.9% at 12M), every complete year; the list stays facts only. Facts, no score, no verdict, no buy / sell wording; footer "Not a forecast: a stock can fall through every level." Nothing here is backtested and it changes no rule or ranking. `scripts/value-levels-probe.mjs` (`.github/workflows/value-levels-probe.yml`, dispatch and branch pushes, prints only) runs the same math on the real filings of a few tickers.
- **Signal suite sunset** (owner, 2026-10-16: "Do it, I guess we no longer
  need the signal suite card, triple record card, plan card"). The
  leader-timing study (`scripts/leader-timing.mjs`,
  `.github/workflows/leader-timing.yml`, research only; ATM 2-year calls
  with the exit plan, 2024+ entries) found a timing signal adds nothing:
  leader + 2 signals 61% win / +54% median (n 1,510) vs **leader any day 60% / +50% (n 2,790)** vs leader on a 5% dip
  60% / +48% vs any stock any day 52% / +7%. So: **Leaders are bought any
  day they qualify.** The nightly ranking ranks every leader (no signal
  requirement), strongest 12-1 return first (`buyVerdict({ leader })` →
  `enter` / `notleader`); "Past results" history = days the stock was a
  leader, one per 21 trading days (`call_hist.plays[key].own.leader` /
  `pool.leader`); alerts = one of a user's tickers **became a leader**
  (ranked today, not last night; sell-signal alerts retired);
  `entry-scan.yml` (buy-zone alerts) runs on dispatch only. Leaders list:
  no signal meter, no 3+ chip; a "200-day trend" tile replaces Momentum.
  **Entry chart** with `FEATURES.signalSuite` off (default): the
  **Leaders panel** (`components/LeaderPanel.jsx`: LEADER / NOT A LEADER,
  the five checks with today's values, the study's record line; SPY daily
  bars fetched from `leaps-entry` for the S&P check) replaces the buy-zone
  status, Signal suite, Triple record and Plan cards; the chart drops Echo /
  Tango / Confluence panes, every price layer (Triple ◆, reclaim zone,
  Bravo ◆, exits, swing lows) and the buy-zone shading / arrows (`plain`
  prop on `EntryChart`); thresholds, backtests and the Replay card hide.
  Candles, 50 / 200-day, W50, crosses, the 200-day / RSI / MACD / IV panes
  and the Daily · Weekly · Monthly switch stay. All suite code stays —
  flip the flag to bring it back.
- **Charts = Leaders** (owner, 2026-10-16: "The charts tab should
  essentially be only leaders"). With `FEATURES.chartsExtras` off (the
  default) `/charts` is the Leaders list alone (`ConfluenceLeaders
  leadersOnly`: title "Leaders", buy side only, 3+ signals chip beside Top
  10 / Yours) — no tab bar, no Momentum list, no Ideas & holdings chart, no
  sell side; Search opens `/charts/entry/:ticker` for any ticker. The tabs
  and their code stay; flip the flag to bring them back.
- **The screens hub** (owner, 2026-12-04: "Your leaning plus screens hubs idea. Build it"). `/charts` (with `chartsExtras` off) is the market card, then a sticky tab row **Strong · Value · Breaking** (`SCREENS` in `src/utils/screens.js`; `cm:screens-tab`, default Strong; `?screen=strong|value|breaking` links straight to one, and the market card's `?leaders=` / `?group=` links open Strong). **Strong** = the Leaders list (heading "Strong", subtitle "Leaders: stocks in the strongest uptrends right now"; a stock on it is still "a Leader"). **Value** = `ValueList.jsx`, sides **Discount** (at or under a company level) · **Premium** (far above its own cash flow); the facts, filters and footers are unchanged. **Breaking** = `TapeScan.jsx` (Fresh Losers, Both facts lit, One fact lit). `/charts/value` and `/charts/tape` redirect to `?screen=value` / `?screen=breaking`; the old links under Leaders are gone. **Also chips:** a stock on another list shows "Also Strong" / "Also Discount" / "Also Premium" / "Also Breaking" on its row (`components/AlsoOn.jsx`, `hooks/useScreens.js` — one fetch per session of `confluence_ranks` buy-side ranked, `value_peers`, `ticker_risks` scan; `screenMembers` / `alsoOn` / `overlapCount`, `npm run screens:check`). Breaking membership = both facts lit or a jump within `FRESH_DAYS`; Discount includes banks. Under the tabs: "N stocks are on two lists today". Facts only: a chip says which lists a stock is on, never what to do. **Sort and filter** (owner, 2026-12-04: "a robust sophisticated first class sort and filter"): every screen list (Strong, Discount, Premium, Breaking) has a search pill, a Sort sheet and a Filters sheet (`components/ListControls.jsx`, `useListQuery`; saved per list on the device: `cm:list:strong`, `cm:list:under`, `cm:list:above`, `cm:list:breaking`), active choices as removable chips with "Clear all" and "N shown". The specs — sort keys (the first = the list's own order) and filters (group, level, checks that must pass, P/FCF and P/B caps, 3-month trend, price range, hide changed-since-report, …) — are data in `src/utils/listQuery.js` (`LIST_SPECS`, `queryRows`; `npm run listquery:check`). Sorting and filtering never change who is on a list. **Value · All + multiple filters** (owner, 2026-12-04: "can I search for companies that are +20x or more?" → "Both"): Value gets a third side, **All** — every fresh company row, lowest price ÷ cash flow first, each row "18× cash flow · usually 35×" and "49% under its usual multiple" (`AllRow`, `cm:list:all`, first 300 shown). New filters: **price ÷ cash flow today at least** 20 / 30 / 40× (`pfcfMin`), **its usual multiple at least** 20 / 30 / 40× (`usualMin` on `value_peers.own_mid`, the 5-year typical from `ownRange`) and **and under it today** (`underUsual`); sorts "Furthest below its usual multiple" (`vsUsual` = pfcf ÷ own_mid) and "Highest usual multiple". `value_peers.own_mid` / `own_low` (migration `20261204230000_value_peers_own_mid.sql`) are written nightly. **Back from a chart** (owner, 2026-12-04): the entry chart drops its "Chart" / "LEAPS entry" eyebrow (the ticker is the title); it leaves its ticker in sessionStorage (`cm:return-ticker`) and Charts, on a back navigation, scrolls that stock's row into the middle of the screen once the list has loaded (`#leader-TICKER` or the row's link) with a brief gold outline. First count (2026-12-04): Strong 16 · Discount 109 · Premium 30 · Breaking 15, one overlap (HST, Strong + Discount) — Breaking's pre-revenue names rarely have value levels, so overlaps will mostly be Strong × Value.
- **Leaders, Robinhood-style** (owner, 2026-10-16: "Can we make the UI
  state of the art like Robinhood app?"). `LeadersView` / `LeaderRow` in
  `ConfluenceLeaders.jsx` (the `leadersOnly` render): a page-level header
  ("As of … close", big "Leaders", "N strong stocks pulling back · tap one
  for the play"), round pill chips (Top 10 · Yours · 3+ signals), a round
  1M–LEAPS segmented control, then one rounded list — ticker + the play
  ("Nov 20 $90 call · $190") on the left, a 3-month sparkline, a price pill
  green / red by the 3-month move (grey for non-leaders). Tapping a row
  opens it in place (the row's sparkline and price pill hide; the ticker
  and the company name sit centered on a row above — ticker 28px bold,
  name in gold (`companyName`: the ticker list's label, `FULL_NAMES` where
  that label is the symbol); no "Buy · at the money" eyebrow on the Buy
  card; owner, 2026-10-16): hero price + 3-month change, a large filled sparkline,
  the Buy card, four tiles (Momentum, Exit below, Past year, Option price),
  signals, the history line, Past results & what-if and a gold "Open
  chart" button. Sparkline data = `confluence_ranks.spark` (last 63
  closes, nightly).
- **Past results graded on the exit plan** (owner, 2026-10-16: "the exit
  is how we make money"; "is the average the most useful metric? is 71% up
  the right word choice?"). Each history cell leads with the **typical
  trade** (median), then "higher / profitable N of 10 (owner chose "profitable")", the bad case ("1 in
  4: −45% or worse", the 25th percentile) and the average, smaller (`Cell`
  in `ConfluenceLeaders.jsx`). The call column is "Call · with your exit
  plan", no longer held to expiry: **swing plays (1M–12M) sell it all at
  +40%** (owner: "sell all at 40-50%" — the low end; the first close at or
  above it), **else after 2 weeks** (10 trading days); **LEAPS** use the
  playbook (70% at +100%, 15% at +200%, runner on a 30% trail, out with 6
  months left). `SWING_EXIT` / `exitTrade` / `exitHistory` / `exitStats` in
  `callHistory.js` (on `oneTrade`; open trades at their mark); nightly →
  `call_hist.plays[key].own.exit` / `pool.exit`. The Buy card's one line
  reads "Past leaders with your exit plan: typical trade +7% · profitable 6
  of 10 times". The stock column keeps the span (1M … 2Y).
- **Leader record** (owner, 2026-10-19: "the replay should be a live record
  of the price gain since becoming a leader"). `src/utils/leaderRecord.js`
  (`leaderStints`, `stintSummary`; `npm run leaderrecord:check`) turns the
  daily Leaders rule into stints on the list: joined = the close the first
  day it qualified, `left_on` = the first day off, shown only (dips of ≤ 21
  trading days — about a month, owner 2026-10-19 after testing 5 / 10 / 21 /
  42 — that end back on merge into one stay), change = join → the latest
  close and the S&P 500 over the same days. Price only.
  **Buy and hold** (owner, 2026-10-19: "leaders should be buy and holds"):
  each join is held to the latest close — dropping off the list is shown
  ("Off the list since Sep 30"), never counted as a sale. Tabs: Past 3
  months / 3–12 months ago.
  `rank-confluence.mjs` rebuilds **`leader_stints`** nightly (as_of × ticker
  × joined_on; past year + every open stint; authenticated SELECT) and puts
  the open stint on `leader_traits.since`. Leaders rows read "+18% since
  Aug 12"; `/charts/leader-record` (link under the list) shows the typical change, higher N of 10, beat the S&P
  N of 10, one row per stint (tap → chart). The option-trade Signal record
  link shows only in Advanced. **Group view** (owner, 2026-10-19): a card
  "All N leaders together · average change" beside the S&P 500 and any stock
  over the same days (`leader_stints.univ_med` / `univ_avg`: every ticker's
  change from the join date, nightly) and "Typical leader … any stock
  typical"; the Leaders list adds one factual line, "Over the past 5 years,
  leaders have done better as a group than one at a time" (not advice to
  diversify — general information).
- **Stars + All leaders** (owner, 2026-10-19: "How can I favorite leaps?"; 38
  leaders ranked, the list showed 10 and said "10 stocks meet the rule"). A ☆
  on every Leaders row (right edge, its own tap target) and in the entry chart
  header adds / removes the ticker from Tracking (`watchlist`) —
  `src/hooks/useTracking.js`, one shared list so a star anywhere updates
  "Yours" at once; optimistic, rolled back on a failed write; removing deletes
  every row for the ticker (no unique key). Starred tickers feed "Yours" and
  the "new leader" alert. The chips read **Top 10 · All N · ★ Favorites**
  (owner, 2026-10-19: Favorites = starred tickers only, holdings live on
  Portfolio; empty state "Tap ☆ on any stock to add it here"; the alerts
  still cover favorites and holdings) (`scope` 'all' / 'every' / 'mine'; "All N" counts every ranked leader).
  The subtitle is plain words for beginners (owner, 2026-10-19): "Stocks in
  the strongest uptrends right now" / "Oil stocks in strong uptrends" /
  "Stocks you've starred" — no rule counts or "tap one for" hints.
- **Same bet card + theme notes** (owner, 2026-10-19: "the companies similar
  leaders are listed clearly with links to them" / "build option 2"). The open
  row's **Moves together** card (title "Moves together: {theme}", line "When
  one falls, the others usually do too. Owning several is like owning one
  bigger position."; owner chose it over "Same bet"; the "Top 10 covers N groups" summary
  under the title was removed 2026-10-19 — the market card's group chips and
  the row tags carry it) lists every ranked leader in the same industry theme
  (a light fetch of all ranked rows, not just those in view; `moves_with`
  fallback) — ticker, rank, company, past-year % — and a tap opens that leader
  in place (scrolls to `#leader-TICKER`) or, outside the list, its entry
  chart. **What's driving {theme}**: the nightly **`theme-notes`** edge
  function (service-role only; `.github/workflows/theme-notes.yml`, 22:07 UTC
  weekdays; dispatch defaults to a dry run) asks Claude Sonnet 4.6 with web
  search (allow-listed news / government domains, ≤ 3 searches) for one driver
  and up to 3 risks per theme among the ranked leaders (≤ 15 themes) →
  **`theme_notes`** (theme × as_of; authenticated SELECT, service-role write).
  Every claim must cite a URL the search returned on an allowed domain, or it
  is dropped; no sourced driver = no note; buy / sell / hold wording is
  rejected. Each call is logged to `claude_calls` (user_id null). **Off until
  the `THEME_NOTES_ENABLED` Supabase secret is `true`** — without it (or
  without credits) the job writes nothing and the card simply doesn't show;
  out-of-credit errors stop the run after the first theme. Notes older than 7
  days aren't shown. Label: "News summary · date · not advice".
- **Leaders = LEAPS only, exits confirmed** (owner, 2026-10-16: "the 1M ..
  LEAPS is confusing … we need to confirm the exits … these stocks are in a
  pull back?" — no: leaders are strong uptrends bought any day). The
  1M–LEAPS selector is gone from Leaders (`play` forced to LEAPS when
  `leadersOnly`; the selector stays on the hidden Pullbacks view). Under the
  chips, one card states the play and the playbook exit (70% at +100%, 15%
  at +200%, last 15% on a 30% trail, out or roll with 6 months left, **no
  price stop** — owner confirmed). Each opened row's Buy card lists those
  exits in dollars per contract ("Sell 70% ≈$2,600 · +100%") and the
  out-or-roll date (`rollBy`, expiry − 6 months); the "Exit below" tile is
  now "Price stop · None". Past results show the LEAPS row only (`PlayLab`
  `rows`). Swing exit stays +40% / 2 weeks in `callHistory.js` (owner) for
  the hidden swing plays.
- **Swing test + the dip swing on the forward record** (owner, 2026-10-16:
  "why can't we do options swings and sell on a 5% spot gain" → "Run it" →
  "Ok"). `scripts/swing-test.mjs` (`.github/workflows/swing-test.yml`,
  research only): 216 variants — entry any leader day / 3% / 5% under the
  20-day high × 30 / 60 / 91 DTE ATM call × exit stock +3/5/7% or call +40%
  × stop none / −3% / −5% × 10 / 15-day hold; picked on < 2024, judged on
  2024+. Results: the +5% stock exit ≈ the +40% call exit (avg +8% vs +6%);
  **stops hurt every variant**; a 3–5% dip entry + call +40% / 3 weeks lifts
  profitable to 6 of 10, typical +43%, avg +14%, but 1 in 4 still ≤ −80%;
  LEAPS stay far ahead (typical +72%, avg +48%). Not adopted. Instead the
  forward record logs **`swing_dip`** nightly (full mode): a leader closing
  ≥ 3% under its 20-day high (`leader_traits.off20`) → the 1M ATM call
  (`playContract`), target +40% on the call, `hold_days` 15 (`DIP_SWING` in
  `rank-confluence.mjs`); graded by `forwardOutcome` like the rest; Signal
  record labels it "Dip swing (test)". Never shown as a suggestion.
- **Same bet** (owner, 2026-10-16: the top 10 sat in chips and oil; "is
  cluster the best taxonomy you can come up with?" — replaced the CLUSTER
  tag). Each ticker is named after the **industry fund it tracks** most
  closely over 120 trading days (`src/utils/themes.js`, `THEMES`: SMH "Chips • AI" (owner, 2026-10-19: not "Chips & AI") (LITE, BE land there too),
  XOP Oil, CRAK Refiners, OIH, KRE, XBI, IHF Health insurers, ITB … then the
  broad XL* funds as fallbacks (XLE named "Oil" so XOM / XLE join the producers), −0.05 so chips don't read as "Tech"; below
  0.6 correlation → no theme; `npm run themes:check`). The nightly ranking
  fetches the funds and writes `leader_traits.theme` ({ name, etf, corr })
  plus `leader_traits.moves_with` (`moveGroups`, ≥ 0.7). The Leaders list:
  a coloured theme tag beside the ticker when 2+ leaders in view share it
  (`BET_TONES`, one colour per bet), a summary under the title — "Top 10 =
  5 bets: Chips 4 · Oil 2 · Refiners 2 · LITE · BE" (`betsOf`) — and on an
  opened row a "Same bet: Chips — Moves with MU, INTC, AMD — they rise and
  fall together. Pick one, or size them as one position." card (falls back
  to "Moves with other leaders" from `moves_with` when no theme is shared).
  Swing plays (1M–12M) all hold 2 weeks at most (owner, same day).
- **Leaders only** (owner, 2026-10-16: "We only want leaders"). The
  winner-traits study (`scripts/winner-traits.mjs`,
  `.github/workflows/winner-traits.yml`, research only, no DB writes:
  ~9,700 past pullback entries as at-the-money 2-year calls with the exit
  plan; traits found on 2021–23, checked on 2024 →) found no entry-day
  trait that separates winners from losers (≈1 in 4 lose half whatever the
  filter), but strength tilts the odds. **Leaders rule** (`LEADER` in
  `src/utils/leaders.js`, `npm run leaders:check`; thresholds = the train
  medians): 12-1 return > +17%, close ≥ 9% above the 200-day, the 200-day
  up ≥ 1.4% over 20 days, 60-day vol in the cheaper 45% of its past year,
  S&P 500 above its 200-day (**dropped 2026-10-19**, owner: the 5-year
  stock test, `scripts/leader-stock-test.mjs`, found no measurable benefit
  and it emptied the list whenever the S&P dipped — `LEADER.spyUp = false`;
  the trait is still computed, the entry chart's Leaders panel shows it as
  market context and the market card keeps the S&P-vs-200-day signal).
  Out of sample: leaders win 61%, median +54%,
  lost half 24% (n 1,024) vs non-leaders 50% / +0% / 27%; the old BUY SETUP
  (dip to the 200-day) did +1%. The nightly ranking ranks **only leaders**
  with 2+ signals on a rising 200-day (`buyVerdict`: `enter` = LEADER · BUY,
  `notleader` = NOT A LEADER with the misses in words, `watch`; NOT YET /
  NOT NOW retired), sorted by signals, momentum up, then 12-1 return;
  `confluence_ranks.leader` / `leader_traits` (traits + `misses`). Rows show
  "+34% past year · 14% above a rising 200-day · options cheap for it". The
  forward record logs leader entries as kind `leader` (earlier `buy_setup`
  rows keep their meaning). Market regime still dominates: 2026 entries are
  −21% median so far (open, marked).
- **Pullbacks plays — at the money** (owner, 2026-10-15: "it is crowded …
  1, 3, 6, 12, LEAPS on pullbacks … pullbacks at the money, either short
  term contracts catching the swing holding 1-2 weeks, and then LEAPS that
  are compounding"). The buy side has one chip row **1M · 3M · 6M · 12M ·
  LEAPS** (`cm:pullbacks-play`, default 1M); every BUY SETUP row shows that
  **at-the-money** call (strike at the price, `playContract`: the
  third-Friday expiry nearest the target, January for LEAPS; Black-Scholes
  on the row's 60-day vol, 2% slippage) with "Hold 1–2 weeks" (1M–12M, the
  swing) or "Hold 6–12 months" (LEAPS), momentum, exit below, the signal
  meter and **one** history line ("Past signals, all stocks, over 1M:
  stock +1% · 1M call to expiry −20%"). The long track-record and own-record
  paragraphs are gone from the row (the NOT NOW verdict still covers a rule
  already losing on the ticker). **History is the stock against itself**
  (owner, 2026-10-15: "it can't really be compared to the S&P … compared to
  itself on the same signal for the same durations as the calls … spot gain
  over the 1M, 3M, 6M, 12M, 2 year intervals"): after each past signal, the
  stock's gain over 1M / 3M / 6M / 12M / 2Y beside the matching ATM call
  bought the next open and **held to expiry** — no random-day or S&P
  column. Under each buy row, collapsed: **Past results & what-if** — that
  table for all five spans (This stock = BUY SETUP, the 2-signal version
  under 3 cases / All stocks; tapping a row picks the play), then a what-if
  sized by amount ($1k / $5k / $10k / $40k, `cm:pullbacks-budget`,
  contracts = amount ÷ cost) after the play's holds (1 / 2 weeks, or 6 / 12
  months) with stock moves (−10…+15% swing, −20…+30% LEAPS), worth, profit
  and the break-even. History: `PLAYS` / `playSpan` in
  `src/utils/callHistory.js` (`npm run callhistory:check`), computed nightly
  by `rank-confluence.mjs` → `confluence_ranks.call_hist.plays[key]`
  (`own.setup` / `own.confluence` / `pool.setup`, each `{ n, stock,
  stockMedian, stockWin, avg, median, win, … }`), one signal per dip
  (`CLUSTER_GAP` 21). Estimates, not quotes: real IV after a dip usually
  sits above trailing realised vol. The 0.75-delta `trade` stays on the row
  for the forward record and the entry chart.
- **Momentum list + forward record** (owner, 2026-10-07: "1 and 3"; the
  swing-grid and magnitude tests found momentum's stock picks — not its
  timing — are what held up). **Momentum list:** `scripts/rank-confluence.mjs`
  (every mode but dry-run) runs `momentumToday` (`src/utils/momentumList.js`,
  `npm run momentumlist:check`) on the bars it already loads: 12-1 return,
  above the 200-day, top tenth of the eligible (≥ 30), daily → 
  **`momentum_picks`** (as_of × ticker, history kept; authenticated SELECT):
  the call `tradeSpec` prices (0.75Δ, ~730 DTE, Black-Scholes on 60-day vol —
  an estimate), and `moveGroups` (120-day return correlation ≥ 0.7,
  union-find) so names that move together are flagged. Charts leads with
  **`MomentumList`** (top 10, "Show all"): the call, about $ per contract,
  % of `profiles.account_size` (amber over 5%), the plan `SWING_PLAN` (sell
  the whole call at +75%, else after 18 months — the swing-grid variant that
  led the test), a cluster warning ("SNDK, MU, WDC… move together"), and
  one record line from **`momentum_record()`** (the latest replay's
  `opt75:378:none` momentum result, losing years, and the random-entry
  control: "the edge is which stocks move, not the day you buy").
  **Forward record:** in full mode the job logs every momentum pick and
  BUY SETUP row the night it first appears (one open log per kind × ticker)
  into **`setup_log`** — the priced call, `SWING_PLAN`, payload; insert-only:
  a BEFORE UPDATE OR DELETE trigger (`append_only_fn`) refuses edits even
  for the service role, and `row_hash` = SHA-256 of
  `setup_log_canonical(row)`, set by trigger (`logCanonical` in
  momentumList.js builds the identical string — verified byte for byte).
  Each logged day is sealed in **`setup_log_days`** (SHA-256 over the day's
  row hashes, ordered by kind, ticker; append-only) — ready to anchor to the
  public-record repo. `forwardOutcome` grades every open log nightly into
  **`setup_outcomes`** (open / hit / capped / expired, call marked like the
  replay). Signal record leads with the **Forward record** card
  (`forward_record()`: totals per kind, latest 40 rows, the last day's root
  hash). Nothing is backfilled; the record starts the first full run after
  merge. Neither changes a live rule.
- **Cross-sectional momentum, a secondary pre-registered rule** (owner,
  2026-10-05, "Word", after the Triple result — every chart-pattern entry
  tested had landed on the random control; slow momentum is the one entry
  family with out-of-sample support). `src/utils/momentum.js`
  (`npm run momentum:check`): at each completed month end, score every
  ticker with a year of history by its 12-1 return (the 12 months ending
  one month earlier), eligible = close above its 200-day, the top decile of
  the eligible names (≥ 30 scored) are the entries (`crossSectionalEntries`,
  `MOMENTUM`). A universe-level rule: the universe job computes the entries
  across all tickers and hands them to `runPrereg` as `extraEntries`
  (`PREREG_RULES` now ends in `momentum`; `RANDOM_RULES` = setup + momentum
  get the 200 random replications). Same pricing, exits, controls, periods
  and export (`replay_trades.rule = 'momentum'`); `summary.prereg.momentum`
  keeps the per-month names / picks. Signal record's pre-registered card
  has a rule switch (primary stays the buy setup; the verdict is the
  primary's). It changes no live rule; the recorded consequence is in
  `docs/signal-engine/preregistration.md` ("Added 2026-10-05"). Not on the
  entry chart (a single ticker can't rank itself).
- **The index call, displayed and tested** (owner, 2026-10-05: "Index
  calls win? Are these calls displayed anywhere?" — the first momentum run
  showed every single-name rule behind the SPY call bought on the same
  dates: +77% vs +38% momentum / +19% buy setup per trade). **Charts** now
  leads LEAPS ideas with the SPY and QQQ calls (`suggest-leaps` returns
  `index: [...]` — same contract rules as the sector picks, not ranked,
  not momentum-gated; rows verdict "Index", `from: 'Index call'`), and the
  SPY row carries one sentence from the test via the
  `index_call_record()` SQL function (per-rule strategy / SPY-control means
  at the calibrated premium from the latest `replay_runs`, plus the index
  rule's own stats once it has run; `indexRecordText` in `Charts.jsx` leads
  with the **SPY monthly-DCA control** — the same call bought every month
  end, overlapping, 116 trades — because the one-at-a-time `index` rule
  yields only ~8 trades in five years and timing luck dominates it;
  "past results, not a forecast"). **Pre-registered rule `index`**: the
  SPY call at each completed month end (`monthEndIndexes`), SPY handed to
  `runPrereg` as an `extraResult` (it isn't in the universe) with entries
  in `extraEntries`; its SPY-same-day control is itself — read the random
  and DCA lines and compare against the single-name rules on the Signal
  record card. Recorded in `docs/signal-engine/preregistration.md` ("Added
  2026-10-05 … the index call as a rule"). Changes no live rule.
- **The swing exit** (owner, 2026-10-05: "maybe the look back is too far.
  We want the app to identify swing trades (LEAPS) and exit at pre-determined
  high prices. It's not about buying vs a random day."). The export showed
  the entries *find* swings — 80–90% of 2023–25 signal trades saw the stock
  rise ≥ 10% inside the trade — while ~10% ever reached the playbook's +100%
  option target after 500+ days; the exit was the mismatch. `exitRule:
  'swing'` in `replay.js` (`SWING`, `swingTargetAt`, `SWING_PIVOT_BARS`): a
  stock price target fixed at entry — the nearest **confirmed** swing high
  above entry (≥ 10 bars after it, so known at entry; +15% when none sits
  within 40%) or a % target — all out at the option's mark on the first
  close at or above it, else at a hold cap (126 days default), a stock stop
  as a variant; `tradeStats` adds `hitRate`, `medDaysHit`, `hitAvg`,
  `missAvg`. It is an `EXIT_RULES` option (Replay card "Swing") and the
  **pre-registered grid** (`SWING_GRID`: targets +10 / +15 / +20% / pivot ×
  cap 2 / 6 / 12 / 18 months (42 / 126 / 252 / 378 trading days — the owner's hold window; the 18-month cap = the playbook time stop on a 2-year call) × stop none / 8% × gate none / SPY above its 200-day on the signal day (`spyRegime`; owner, 2026-10-05, after every version lost in 2022) = 112; `runSwingGrid` in `prereg.mjs`,
  `SWING_RULES` setup / confluence / momentum / triple, at the calibrated
  premium) → `summary.prereg.swing` with per-variant all / P1 / P2 / by
  signal year and a 50-replication random control for the default variant
  and the four leading option-target variants (`SWING_CONTROL_KEYS`,
  `randomByVariant`; the card's Random column, all periods only);
  Signal record's **Swing exit** card (rule and period switches, "Last 2
  years"). Reading rule and weaknesses recorded in
  `docs/signal-engine/preregistration.md` ("the swing exit"). The entries
  and every live rule are unchanged.
- **Rule optimizer** (owner, 2026-10-04: "do everything mathematically
  possible to get the guarantee closest to 1.0" — advised: 1.0 is a
  statement about the future; what can be pushed is out-of-sample
  expectancy). `src/utils/optimizer.js` (`npm run optimizer:check`):
  entry grid (minScore 2|3 × window 3|5|10 × trend rising|any|above50|
  rising50 × required signal none|zone|bravo|echo|tango|macd = 144) ×
  exit grid (t1 × t2 × trail × targets|both × delta 0.6|0.75|0.9 × DTE
  540|730 = 432), searched in stages (entries with the default exit →
  top 5 per fold × every exit → entries again with the best exit).
  Score = mean option return (open marked) − 0.5 × share lost ≥ 50%,
  × n/(n+30). **Walk-forward** by signal date: fold A trains < 2024,
  tests 2024; fold B trains < 2025, tests 2025→. The rule is chosen on
  train and reported on test; the final rule is chosen on everything but
  its expected numbers are the folds' test results. Also the Pareto
  frontier (catch rate vs average) and by-year. `scripts/optimize-entries.mjs`
  in `.github/workflows/optimize-entries.yml` (Sundays, dispatch, branch
  pushes) → one `optimizer_runs` row (authenticated SELECT). Signal
  record shows it first as **Best rule found** (vs today's rule, fold by
  fold, the trade-off list). **It never changes the app's rules** —
  adopting a found rule is the owner's call, after it holds up out of
  sample. No tuning to one chart (the NOW rally): a rule tuned to one
  chart fits that chart and fails forward. **First run (2026-10-04,
  545 tickers, 4,588 candidates, 9 min):** best rule = 3+ buy signals
  within 3 days with MACD among them, 200-day rising → 60-delta call,
  sell 70% at 3x, 15% at 5x, trail 40%. Out of sample +38% avg / 46%
  win / 31% lost half / catch 11% on 441 trades vs today's rule +18% /
  48% / 26% / catch 20% on 948. Both folds picked the same exit but
  different entries (`stable: false`); the lift is in the average (fat
  right tail), not the median (−10% vs −5%) or the win rate — not
  adopted.
- **Signal suite on the entry chart** (owner, 2026-10-03: "for better
  entries and sell signals"). A JS port of the TradingView suite in
  `plugforsuccess/wiley-indicator-suite` (Bravo trend, Echo momentum,
  Tango money flow, Hardening ★ confluence, Exit Meta) in
  `src/utils/signalSuite.js` (`suiteModel`; `npm run suite:check`), with
  the Pine defaults. UI names: the pillar names only — never "Wiley"
  (old brand). Two fixes vs the Pine: the Bravo "regime flip" exit and
  Hardening's daily agreement read Bravo's **regime** (close and fast EMA
  above / below the basis) instead of its cooldown-gated signal stream,
  which dropped to 0 the bar after every signal. `leaps-entry` also
  returns SPY + ^VIX daily closes (relative-strength booster, VIX < 30
  gate for bulls). Entry chart: Echo and Tango panes (adaptive rails,
  dots where they cross); price layers (`cm:entry-layers`) Hardening ★
  (gold ▲ bull under the candle, red ▼ bear above), Exits (small red
  squares, E / T / B) and the Bravo band (off by default); a **Signal
  suite** card under the status panel — Entry (latest Hardening bull)
  and Sell (fresh Hardening bear, else fresh exit, else the latest)
  tiles, "fresh" = within 10 trading days, plus each pillar's state; the
  backtest has tabs Buy zone / Hardening ▲ / Sell signals (sell "win" =
  the stock fell after), and the Hardening tab lists near-misses by gate.
  Each pane has a **header strip above its data** (owner, 2026-10-03):
  the title and live values sit on their own row — the pane's top scale
  margin is the header height (46px price, 30px others) over the pane
  height, recomputed on resize; 0–100 scales blank tick labels past 100.
  **Pillar signals are diamonds in the suite's colors** (owner,
  2026-10-03): blue = bull, red = bear (`--color-suite-bull` /
  `--color-suite-bear` tokens, signals only — gains / losses stay green /
  red), styled after TradingView's (owner's reference): a soft fill, a
  bright outline in the same hue and a thin background-color ring. Echo /
  Tango diamonds sit in a **signal lane** along the bottom of their pane
  (a faint strip; the line keeps a bottom margin above it), and their
  areas are blue above zero / red below. On the price chart (owner,
  2026-10-03): **Bravo diamonds** (layer "Bravo ◆", on by default) — solid,
  "B" inside, blue under the candle where Bravo's bull condition turns on,
  red above where the bear one does, at most one per 5-bar cooldown
  (`bravo.bullOn` / `bearOn`); **exits** are hollow red diamonds above
  the candle with the reason inside (E / T / B), stacked over a Bravo
  bear diamond on the same day. Letters go inside the diamond. Drawn by
  `components/chartDiamonds.js` (a series primitive — the library has no
  diamond marker). Hardening keeps its gold ▲ / red ▼ arrows.
  Every pane has a **violet title** (`PANE_TITLES`) and a small violet
  maximize button at its top right that opens that pane alone full
  screen (`FullPane` in `LeapsEntry.jsx`; Esc or X closes).
  **Hardening is hidden** (owner, 2026-10-03: "prevents trades and isn't
  helpful" — maybe rebuilt later): `FEATURES.hardening = false` hides its
  layer, the buy-zone confirmation row, the backtest tab / with-without
  table, and the Signal suite tiles fall back to the **Bravo diamonds**
  (Entry = latest Bravo bull, Sell = fresh Bravo bear or exit); the
  backtest tabs read Buy zone · Bravo ◆ · Sell signals (Bravo bears +
  exits). The Hardening entry alert is off too (`HARDENING_ALERTS` in
  `entryEvents.js`; entry-scan v2 is deployed with a buy-zone-only subset
  of the shared files — redeploy from the full `_shared` copies to bring
  it back). The Hardening code and checks stay.
  **Bravo diamonds = TradingView's** (owner, 2026-10-03: "extremely
  important"): exactly the Pine's plotted event — the bar the raw
  condition turns on, **no cooldown** (`bravo.bullOn` / `bearOn`); the
  layer setting moved to `cm:entry-layers:v2` (default Bravo ◆ + Exits),
  since choices saved before the layer existed left it off. **Panes:**
  Echo and Tango sit right under the price (`SUB_PANES` order);
  `EntryChart` creates every pane up front (`chart.addPane(true)`) — the
  library appends a pane when a series asks for an index past the last,
  so out-of-order series landed in the wrong pane.
  **Timeframe: Daily (default) · Weekly · Monthly** (owner, 2026-10-03;
  daily = the chart's own bars, like TradingView on a daily chart — no
  extra fetch; Daily came back once Hardening was hidden). The switch
  sits at the **top of the chart card** (owner, 2026-10-07 — it was hard
  to reach at the top of the Signal suite card, which now only names the
  interval; a "Loading weekly candles…" line shows until the bars arrive).
  It (`cm:suite-tf:v2`) runs the whole suite on that interval, and
  **the candles follow it** (owner, 2026-10-03): Weekly / Monthly draw
  those bars with the same indicator math run on them (200W / 50W
  averages, "% vs 200-week", weekly RSI / MACD, the suite on its own bars;
  `INTERVALS` / `paneTitle` in `EntryChart.jsx`) and drop what only exists
  daily — buy-zone shading and arrows, MACD-confirm dots, the IV Rank /
  IV vs HV panes, the W50 line; the status card stays daily. Tiles and
  backtest rows jump to their bar on whichever chart is shown (daily rows
  map to their week / month). **Every pane has a date row** under it
  (owner: dates missing on the minimized view) — years always, months in
  the gaps under a two-year view, ≥ 56px apart; Echo / Tango lanes sit
  above it (`laneOffset`); the last pane keeps the chart's own axis.
  Older notes on the interval:
  `leaps-entry` with `suite: '1wk' | '1mo'` returns the ticker's full
  Yahoo history ("max") plus SPY / ^VIX on the same interval (the
  200-bar warm-ups need it). `normalizePeriods` merges Yahoo's live
  duplicate bar; `suiteOnDays` places each period's values on the daily
  candle its week / month closes on (the current period on today), so
  nothing shows early, and the Echo / Tango panes ("Echo · Weekly") and
  the Bravo band draw as steps. Ages read in weeks / months; "fresh" =
  within 2 weeks / 1 month. The Hardening ▲ and Sell backtests use the
  period bars over the full history, returns after 13 / 26 / 52 weeks or
  3 / 6 / 12 months; rows on the daily chart jump to it. The buy-zone
  confirmation window is 10 trading days (weekly) / 21 (monthly). No
  yearly: the 200-bar warm-ups never finish on yearly bars.
  **Everything in the Signal suite card is tappable** (owner, 2026-10-03):
  the Entry / Sell tiles jump the chart to that signal ("View on chart":
  ~3 months either side, crosshair on the bar — `jump` prop on
  `EntryChart`); Echo / Tango rows open their pane full screen; the
  Bravo row turns the Bravo band on; position rows open the holding in
  Portfolio. Backtest rows jump the chart to their date too.
  **Where the suite applies** (owner, 2026-10-03): its exits suit **GEX
  spreads and share holdings**, not LEAPS. The Signal suite card lists the
  user's open positions in the ticker: shares → "the sell signals apply";
  LEAPS → "your exit plan decides". Charts' share-holding rows add a
  violet "Signals" link to the entry chart. **Hardening is a
  confirmation, not a buy-zone condition** (advised, owner asked): a
  status row "Hardening confirmation (optional)" when a Hardening bull
  fired within 10 trading days, and the Buy zone backtest splits trades
  into with / without Hardening (avg 3M / 6M / 12M) — promote it to a
  condition only if confirmed trades clearly do better across tickers.
  **Advisory only:** sell signals don't change the LEAPS exit playbook
  or the bot's decisions. With the Pine gates (ATR expansion ≥ 1.1× in 5
  bars, Echo ≥ 15 points in 5 bars) daily Hardening signals are rare.
- **LEAPS bot.** Mode (places trades only on managed accounts, else
  suggests), risk tier, **Today's checks** — one decision per holding
  from `dailyDecisions` in `src/lib/holdingChecks.jsx` (time stop →
  targets → runner trail → roll window → wait for long-term → hold; the
  same checks feed Home's Needs action via `needsAction`) — and
  **History** from `ldp_audit_log` (newest 50). Linked from Home's Needs
  action card.
- **Taxes.** Tax if sold today (investments netted + real estate) and
  tax on income / yr; gains by character; **Waiting for long-term**
  (short-term winners, date, savings); **Losses you could use** (biggest
  first, each limited to the gains left to offset + the $3,000 ordinary
  deduction, the rest carries forward; one wash-sale line); income tax
  by kind (ROC shown as due at sale); the rate breakdown
  (`components/RateBreakdown.jsx`, shared with Portfolio's View rates).

## Risk facts on holdings + the milestone ledger (owner spec v2, 2026-10-26)

Spec: `docs/holdings/milestone-ledger.md` (kept verbatim, with build notes).
The scored Fade Screen failed its pre-registered mark and its follow-ups
(`docs/signal-engine/variants.md`, 2026-10-26: points down, but one flagged
stock in three also doubles; the doublers are not the dated binaries and the
two carrying factors alone double just as often) — **closed.** What ships is
**one card per holding: the ledger on top, two risk facts under it, no
score, tier, color or verdict.**
- **`ticker_risks`** (ticker PK; authenticated SELECT, service-role write):
  one row per ticker a user holds (open share / option rows) or has starred,
  from `scripts/holding-risks.mjs` in `.github/workflows/holding-risks.yml`
  (weekdays 22:20 UTC; dispatch and branch pushes default to a dry run; funds
  skipped). `catalyst` = the latest close up ≥ 10% on ≥ 3× volume within 60
  sessions and how many sessions in a row the stock has closed below it;
  `shorts` = FINRA short interest vs the settlement ≥ 30 days earlier, the
  price over that span, % of shares out; `runway` = cash and the latest
  quarter's operating cash flow (SEC XBRL) — plain numbers, never a signal.
  `src/utils/holdingRisks.js` (`riskRow`, `holdingRiskFacts`, `bothLitLine`,
  `cashLine`; `npm run holdingrisks:check`). The two sentences: "Has not
  held its Jul 2 close ($5.90) for 78 sessions; now $3.05." (shows at 20+
  sessions below) and "Short interest +25% in 61 days to 17.4% of shares
  out; price −48% over the same window." (SI up ≥ 15% **and** price down
  ≥ 10%; SI up alone was mildly positive in the test and is not shown).
  When both are lit, one more line gives the test's own reading of months
  with both (row "1 + 2": 18% lower at the median, doubled one time in
  three) — counsel has not reviewed showing that figure; it is one sentence
  and easy to flag off. `RiskSentences` in `components/RiskFacts.jsx`
  (holding card via `RiskNotices` in `Leaps.jsx`; the entry chart's "Risks
  to watch" card). Insider selling, shelf filings and a runway countdown are
  deliberately not shown.
- **Milestone ledger** — `holding_milestones` (own rows, RLS; per user ×
  ticker, optional position id): each dated promise (`due_date` = first
  promised, `current_due` = the latest restatement, `slips` = how many times
  it moved, `source` "Q4 2025 call", `evidence` "8-K naming the cert"),
  status pending / met / missed / **unmentioned** (dropped out of the
  script — the earliest slip signal). `src/utils/milestones.js`
  (`milestoneState`, `ledgerSummary`, `ledgerLines`, `callChecklist`;
  `npm run milestones:check`). Header lines: "Next: UL certification · due
  Dec 31 (66 days)", "3 due this quarter · 1 past due, unconfirmed · 1 not
  mentioned on the last call", "1 of 3 met on time · 1 date moved, 168 days
  on average · 1 missed", then "Cash $61M at Jun 30 · $17M used in the
  latest quarter". Row actions: Met · Missed · Not mentioned · Date moved
  (keeps the first date, bumps slips). `components/MilestoneLedger.jsx` on
  every share / option holding card (not crypto). **Call alerts** (bell,
  `alert_type` `milestone_call_tomorrow` / `milestone_call_check`, written
  by the nightly job from `earnings_calendar`, unique per user × type ×
  ticker × date; tap opens Portfolio): the day before a call, the open rows
  due by quarter end it must confirm; the day after, what is still
  unconfirmed. No web push from this job yet. The ledger never feeds a score.
- **Gaps closed 2026-10-26 (owner: "Make changes").** **Published ledgers:**
  an admin's rows can be published (`holding_milestones.published`; the
  modal's "Publish this ledger to every subscriber" switch; new rows inherit
  the ticker's state) and are readable by every subscriber
  (`holding_milestones_select_published`; a BEFORE trigger,
  `holding_milestones_publish_guard`, clears the flag for non-admins) —
  shown with a "Cash Moves" tag, read-only, beside the reader's own rows.
  The nightly risk job also covers published-ledger tickers. **The ledger
  on the entry chart** (`/charts/entry/:ticker`, `compact` prop) for any
  ticker, held or not. **The slip rule:** `leaps_tax_profiles.slip_rule`
  (Settings → On a slip, free text, the user's own words); `slipActions` in
  `holdingChecks.jsx` turns ledger rows marked missed / not mentioned /
  moved in the last 7 days into "Your plan today" rows on Home — the fact,
  then "Your rule: …" (or "no slip rule yet"). The app never supplies the
  rule. **The basket's forward record** shows on `/charts/leader-record`
  (`BasketCard`; `src/utils/basketRecord.js` equal-weight index across
  rebalances, `npm run basketrecord:check`) — starts at one close, no
  backfill, "too short to read" under 63 closes. **Research:** the Fade
  report sizes the survivorship hole (float-range filers with no listed
  ticker today) and prints a by-year table — 2022, a down year, is in the
  data.
- **The tape scan (`/charts/tape`, "Stopped believing"; owner, 2026-10-26:
  "When does the app run a scanner to find these stocks?" → "Build").**
  `scripts/tape-scan.mjs` in `.github/workflows/tape-scan.yml` (weekdays
  22:40 UTC; dispatch and branch pushes default to a dry run): universe =
  SEC public-float filers with a listed ticker, not a fund, pre-revenue
  today (revenue < $25M or none **and** operating cash flow ≤ $2.5M a
  quarter — `OCF_MAX`, keeps lenders out), ≥ 80 daily bars and a 20-day
  dollar volume ≥ $1M (~280 names), FINRA short interest, then `riskRow`
  per ticker → `ticker_risks` with `scan = true` (partial index) and
  `spark` (last 63 closes); tickers that leave the universe get `scan`
  cleared, rows for held / starred tickers are untouched. The page
  (`src/pages/TapeScan.jsx`, linked under Leaders): "Both facts lit" rows
  (ticker + last price, 3-month sparkline, red price-since-the-jump pill,
  "Below its Jul 2 jump ($68.40)" with the sessions-below bar against 120,
  amber shorts chip, red price chip, muted cash line), then "One fact lit"
  collapsed. The value in the jump line's parentheses is the jump-day
  close. **Fresh jumps** (owner, 2026-11-14: "I can't wait 20 sessions after the
  jump … signal me on the jump"): a section above Both facts lit listing every
  scanned stock whose latest jump closed within the past 7 days (`catalyst.event`,
  the same jump the list later counts from) — jump %, jump close, % since, short %
  of shares and cash; one outcome line from the second-jump test's control A
  (877 jumps, 2024 →: −12% median at six months, 45% fell 40%+, one in four
  doubled). Updated after each close; facts, no trade wording. Renamed
  **Fresh Losers** (owner, same day: "call it fresh losers"; capital L — owner). **Loser rules on the
  entry chart** (owner, 2026-11-14: "for stopped believing stocks why is the leader
  rules shown"): a ticker with a `ticker_risks` row where `scan = true` shows
  `components/LoserPanel.jsx` in place of the Leaders panel (and of the Risks card):
  eyebrow "Loser rules", headline ON THE LIST (both facts) / ONE FACT LIT / FRESH
  LOSER (jumped within 7 days) / NOT ON THE LIST, four checks — big jump in 60
  sessions, not held 20+ sessions, shorts up 15%+, price down 10%+ same window —
  and the test's outcome line for both / fresh. `loserChecks`, `FRESH_DAYS`,
  `FRESH_JUMP` in `holdingRisks.js` (`npm run holdingrisks:check`). **Puts & shorts,
  owner only** (owner, 2026-11-14: "for losers we care about puts and shorts only"):
  for `profiles.is_admin` the card adds the three instruments the bear tests used,
  priced today with the tests' model (`src/utils/loserTrades.js`, `bearPlan`: ATM put
  126 days, put spread 63 days ATM / one expected move lower with the 40% cap, short
  shares with borrow 30–100%; σ = 1.3 × 60-day vol, 2% slip — estimates, not quotes;
  `npm run losertrades:check`), "Options likely / unlikely" (≥ $3 and ≥ $10M a day),
  and the recorded test result for the setup (fresh → the jump test's control A;
  on the list / one fact → the list-entry test). Subscribers never see a trade. **Jump record** (owner, 2026-11-14: "Yes build it. Make sure we include the earnings dates in your reporting"): `jump_record` (ticker × jump_date; authenticated SELECT; a trigger refuses deletes and changes to the signal fields — jump close / %, earnings tag, report date, SI %, cash / burn; migration `20261114200000_jump_record.sql`) — `tape-scan.mjs` logs each fresh jump once the night it is seen (no backfill), tagged **on earnings** when an SEC 8-K item 2.02 was filed from 3 days before to 1 day after the jump, with the **next report** (`earnings_calendar`, else the last 2.02 + 91 days, "est."), then fills `path` (change and deepest drop from the jump close at each quarter month reached, `recordPath`) nightly for 200 days. `src/utils/jumpRecord.js` (`npm run jumprecord:check`). Shown as the earnings chip + next report on Fresh Losers rows and the Loser rules panel (`components/EarningsLine.jsx`), and the **Jump record** card on `/charts/tape` (1W / 2W / 1M / 2M / 3M / 6M: jumps, typical change, share lower, share down 20%+; All / On earnings / Other). The fade test's jump path splits earnings vs other jumps the same way (preregistration addendum 4). **Non-earnings jumps are the signal's focus** (owner, 2026-11-14): since 2024 they were −18% at six months (64% lower, n 942) vs about flat for earnings jumps (n 136) — `FRESH_SPLIT` in `holdingRisks.js`; Fresh Losers lists non-earnings jumps first (then untagged, then earnings) and its outcome line and the Loser rules panel's quote the group the jump is in. The trades are re-graded on non-earnings jumps only (short-window addendum 5). **It is a watch list of facts, not a play:** the straddle test
  (variants.md, 2026-10-26) found long volatility on these names loses
  more than the universe at every premium and exit (B' −37.6% avg vs
  −18.6%, 305 months) — the moves are priced in — so nothing long-vol
  ships and no trade wording appears on the page. Migration
  `20261026050000_ticker_risks_scan.sql`.

## NIGHTFLOW (`/orderflow`) — order-flow intelligence

Built 2026-10-08 (owner: "NIGHTFLOW — Order Flow Intelligence Engine").
Buy/sell pressure for low-float stocks: CVD (10 s / 1 m / 5 m / 15 m /
session), price-vs-CVD divergence A–E, sell-side absorption (aggressive
buying + ≥ 2 of 4 independent conditions), distribution risk (9 factors,
profit-taking vs sustained only when the data says so, else
"uncertain"), liquidity / withdrawal / hypothetical fills ($250–$100k,
displayed vs executable vs modelled), the 0–100 Selling Pressure Risk
Score (weights 25/20/20/15/10/10 — **hypotheses, not validated**) and
alerts with evidence, quote quality, source and limitations. Full spec,
feed coverage and validation plan: **`docs/nightflow/README.md`**.
- **One engine** — `src/utils/orderflow/` (pure JS). The dxlink-worker
  runs a generated copy (`dxlink-worker/src/orderflow/`, plus
  `_shared/orderflowDilution.js`): edit `src/utils/orderflow/`, then
  `npm run orderflow:sync`; `npm run orderflow:check` (73 checks) fails on
  a stale copy. Classification is Lee–Ready on the NBBO stamped on each
  dxFeed TimeAndSale print, tick-rule fallback; late / out-of-sequence /
  average-price / auction / off-market prints are volume but never
  classified; corrections and cancels are applied by id. Never candle
  colour.
- **Data:** live = dxFeed TimeAndSale + Quote + Summary through the
  existing Tastytrade DXLink worker (`orderflow.ts`) for symbols in
  `orderflow_watchlist` (owner-managed, ≤ 25) → `orderflow_state` /
  `orderflow_alerts` (realtime) + `orderflow_prints` / `orderflow_quotes`
  (30-day replay store). **No Level 2** on that feed (depth beyond the
  NBBO is modelled and labelled) and **no overnight ATS coverage** — the
  engine disables analytics in 20:00–04:00 ET rather than estimate.
  Dilution: `orderflow-dilution` edge function (SEC EDGAR filings + Yahoo
  float, 12 h cache in `orderflow_dilution`).
- **Modes:** Live (offline banner when the worker is down — nothing
  invented), Replay (recorded day, run in the browser on a clock; alerts
  link to "Replay this moment"), Synthetic (seeded scripted scenarios,
  banner "SYNTHETIC DEMO — generated data, not market data", symbol
  DEMO). "What's running on what" lists live / replay / synthetic / model
  / unavailable per function.
- **Validation:** `npm run orderflow:backtest -- --db --symbols … --from …
  --to …` (walk-forward score threshold, coverage, false positives, time
  to reversal, MAE, outcomes, sessions, costs). **Not validated on real
  data yet**; claim nothing predictive until held-out results support it.
- **Safety:** monitoring, alerts and simulation only — no orders, no
  brokerage credentials, no automation without a separately approved
  implementation. Never add spoofing, wash trading, manipulative order
  placement or anything trading on MNPI. Live analytics wait on the
  dxlink-worker deploy (Fly billing).

## Simulator (`/simulator`)

After-tax what-if sandbox; nothing is saved. Same math as `/leaps`.
- **Grow** — add money over time. Opens on the user's largest share /
  income / crypto holding (prefilled; income holdings start at 0% price
  growth); the list also has **All holdings** (every share / income /
  crypto holding at its own yield and income type, cash at its APY —
  T-bills as Treasury, the rest as ordinary interest — ROC preferreds
  flat, new monthly money in its own sleeve; real estate and options
  left out; `portfolioProjection()` sums per-sleeve `growthProjection`
  runs, sale tax per sleeve) and a new investment; monthly contribution, years, price growth, yield, income
  type, reinvest or take payouts as cash. `growthProjection()` in
  `afterTax.js` runs month by month (payouts taxed as paid via
  `incomeTaxRate`, reinvested after tax into basis; ROC lowers basis and
  is taxed past zero) and shows the after-tax value if sold at each year
  end at long-term rates.
- **Sell** — opens on the largest investment. One sale (from a holding or new: cost, sell price, bought /
  sell dates) under your setup vs a what-if residency, filing status and
  income, side by side, plus what waiting for long-term would keep. CPA
  rate overrides carry over only while the what-if matches your setup.

---

## LDP engine (`ldp/`) — automated LEAPS

Python package (stdlib only, 3.11+) that buys long-dated LEAPS on sector
ETFs (core) plus risk-gated small-cap satellites through **Tradier**,
and decides daily when to sell using each user's after-tax math. Start
with `ldp/README.md`. Tests: `python -m pytest -q ldp` (CI:
`.github/workflows/ldp-tests.yml`).

- **Its own trading rules.** LDP buys single-leg long calls, not
  spreads, and sizes satellites at 5% per name / 15% total. That
  deliberately differs from the Cash Moves spread rules above (spreads
  only, 2% per spread), which still govern the manual / GEX flows. LDP
  thresholds live in `ldp/config.py`; never hard-code them in rule
  modules.
- **Compliance gate.** Auto-trading only when the account is
  `managed`; self-directed accounts get suggestions, whatever the risk
  tier. `ldp_audit_log` has a CHECK that rejects a `trade` row unless
  it is `auto` on a managed account. Do not remove it.
- **Exit playbook (owner, 2026-10-02) — the default everywhere.** Every
  LEAPS is risk capital that can go to zero: **no hard price stop**, cut
  only when the thesis breaks (failed trial, dilution, broken business).
  Target 1 **+100% on the option → sell 70%** (cost back plus profit);
  Target 2 **+200% → sell 15%** (half of what's left); the last 15% is
  the **runner, exiting on a 30% give-back from its peak**. Time stop:
  roll window at **9 months** left, **exit or roll at 6**. Taxes come
  after the plan: wait for long-term only if it lands before the roll
  window opens. Buy with **18–24+ months** to expiry. When a buy fills
  the engine rests a **GTC limit sell for Target 1**. Targets are
  pre-tax; every sale still shows its after-tax dollars. Stored in
  `ldp_risk_profiles.exit_ladder` / `rung_fractions` (total ≤ 1, rest =
  runner) / `runner_trail_pct`; position peaks in
  `leaps_positions.peak_unit_value`. Engine: `ldp/config.py` ExitConfig,
  `ldp/ladder.py`, `ldp/rules.py`; app mirror: `EXIT_PLAYBOOK`,
  `allocateWithRunner`, `runnerPlan`, `timeStop`, `longTermFitsPlan` in
  `afterTax.js` (same contract split, ties go to selling). Change the
  rules only with the owner. This playbook is separate from the spread
  rules above (−50% stop etc.), which still govern GEX spreads.
- **Risk beats tax.** Sell rules 1–3 (thesis / satellite hard reject /
  time stop / runner trail) run before any tax-motivated hold. Keep that
  order.
- `ldp_risk_profiles` and `ldp_audit_log` are service-role write only.
  Users read their own rows. Users must never be able to edit their own
  tier or account tier.
- Limit orders only. `LimitOrder` can't express a market order; keep
  it that way.
- Thresholds the edge function needs come from
  `supabase/functions/_shared/ldpConfig.generated.ts`, generated by
  `python -m ldp.tools.export_edge_config`. After changing a risk rule
  or threshold in Python, regenerate it and the parity fixtures
  (`python -m ldp.tools.export_risk_fixtures`), then run
  `npm run ldp:risk:check`.
- Changing the onboarding disclosure text means bumping
  `LDP_DISCLOSURES_VERSION` in both `LeapsOnboarding.jsx` and the
  `ldp-onboarding` function.
- The engine's tax math is incremental (`T(income+gain) − T(income)`,
  NIIT only above the threshold). The `/leaps` page (`afterTax.js`)
  uses combined marginal rates per its spec, so the two can differ
  slightly for gains that straddle a bracket.

---

## Automated Jobs Schedule

```
8:30am ET  — anchor-signals.yml
             Fetches signals without GitHub SHA
             Writes hash file to pharma-edge-public-record
             Commits + pushes to public repo
             GitHub commit SHA stored back to signal

Continuous — dxlink-worker (Fly.io)
             Streams Greeks + OI to dxlink_quotes during RTH; NIGHTFLOW
             prints / quotes / snapshots / alerts for orderflow_watchlist

Periodic   — monitor-positions.yml
             Polls Tastytrade for fill status on open orders

5:40pm ET  — confluence-rank.yml (weekdays, 21:40 UTC)
             Ranks ~564 tickers on buy / sell confluence → confluence_ranks
             + confluence_pool; top-10 alerts (bell + Resend email placeholder)

Sunday     — optimize-entries.yml (15:23 UTC)
             Entry × exit rule search, walk-forward → optimizer_runs (/charts/record)

Saturday   — replay-universe.yml (14:17 UTC)
             Day-by-day LEAPS replay of every ticker → replay_runs (/charts/record)

6:50pm ET  — value-peers.yml (weekdays, 22:50 UTC)
             Price multiples + industry group per universe ticker → value_peers

6:10pm ET  — iv-quotes.yml (weekdays, 22:10 UTC)
             30-day ATM IV → iv_history; ~0.75Δ ~2-year call bid/ask → leaps_quotes

5:20pm ET  — entry-scan.yml (weekdays, 21:20 UTC)
             Entry alerts: LEAPS buy zone YES / weekly Hardening bull
             on each user's Tracking + holdings tickers → bell + push

Periodic   — snapshot-gex.yml
             Refreshes gex_snapshots cache for the curated tickers
```

**Workflows removed 2026-12-02** (owner: "Delete the obvious ones"; scripts,
edge functions and docs kept — only the `.github/workflows/*.yml` files went,
so older notes in this file that name them describe history). The eight
GitHub had already disabled since August, for the hidden spread bot,
leaderboard and retired biotech alerts: `bot-daily-report`,
`bot-evaluate-exits`, `bot-evaluate-multileg-exits`, `bot-scan-strategies`,
`leaderboard-snapshot`, `send-catalyst-alerts`, `trigger-eval`,
`worker-health`. And nineteen finished research runners: `combo-traits`,
`emerging`, `extended-earnings`, `fade-test`, `insider-test`,
`leader-extension`, `leader-fix-test`, `leader-portfolio-test`,
`leader-quality-test`, `leader-stock-test`, `leader-timing`, `magnitude-test`,
`momentum-now`, `preearnings-runup`, `sec-probe`, `swing-test`, `top-forming`,
`weakness-test`, `winner-traits` — run a script by hand (`node scripts/….mjs`)
or restore its workflow from git history to repeat a study. `anchor-signals`
(the public hash record) was left in place, disabled; the owner hasn't decided.

All jobs use `workflow_dispatch` for manual triggering during
development. Always test with manual trigger before relying on the cron
schedule.

---

## Public Record Repository

Separate public GitHub repo: `pharma-edge-public-record`

This repo is the immutability proof layer. Every signal hash is committed
here. The commit SHA becomes part of the signal record. The public track
record page links directly to these commits.

**Rules:**
- This repo must remain public forever
- Never delete commits from this repo
- Never force-push to this repo
- The `GH_PAT` secret must have write access to this repo only

---

## Common Tasks

### Running the frontend locally
```bash
cp .env.local.example .env.local   # then fill in Supabase URL + anon key
npm install
npm run dev                        # http://localhost:5173
```
The service worker only registers in production builds (`npm run build &&
npm run preview`) so dev hot-reload isn't fighting cached assets.

### Applying database migrations
Migrations live in `supabase/migrations/` named
`<YYYYMMDDHHmmss>_<name>.sql`. Apply via the Supabase CLI:
```bash
supabase db push --project-ref rghoynbaykeyjbhqmaff
```
Or via the MCP server (`apply_migration`) — pass the SQL as `query` and a
snake_case `name`. After every schema change, run advisors and resolve
any ERROR/WARN before merging.

Never edit a migration that has already been applied to production. Add
a new migration that supersedes it.

### Deploying Edge Functions
On push to main, `.github/workflows/deploy-edge-functions.yml` detects
changed `supabase/functions/<name>/` directories and deploys each
automatically. For manual deploys, use `workflow_dispatch` with the
function name, or run locally:
```bash
supabase functions deploy <name> --project-ref rghoynbaykeyjbhqmaff
```
Edge Function errors are silent to the user — check Supabase logs after
deploy.

### Running scraper helpers locally
```bash
cd scraper
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# Fill in .env values
python anchor_signals.py     # or send_alerts.py
```
Use a virtualenv. Never pass `--break-system-packages` to pip — it
bypasses PEP 668 and pollutes the system Python.

---

## Security Rules

1. **Never log API keys** — not in console.log, not in error messages
2. **Never expose SUPABASE_SERVICE_ROLE_KEY** to the frontend — it
   bypasses all RLS
3. **Never call Anthropic API from React** — always via Edge Function
4. **Never store financial account numbers** in the database
5. **Never add Polymarket** — legally prohibited for US persons under
   CFTC regulations
6. **Always validate user ownership** before any database write — RLS
   handles reads but double-check writes in Edge Functions

---

## Owner

**Cameron Wiley**
Conyers / Atlanta, GA

Questions about business logic, trading rules, or strategy decisions go
to Cameron directly. Do not infer intent — ask.

---

*Last updated: 2026-05-09 (biotech retirement)*
