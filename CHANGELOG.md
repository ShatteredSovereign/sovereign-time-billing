# Changelog

All notable changes to `sovereign-time-billing` are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Features
- Empty-practice UI: a CPA can add staff, clients, billing codes, and engagements, log time in hours, review WIP, generate and save an invoice, issue it, record a payment, and post trust/IOLTA deposits, refunds, disbursements, and earned-fee transfers from the local dashboard. Dollar inputs are parsed to integer cents. Records persist in `ledger.json` across restarts.
- Practice UI now also covers firm invoice letterhead, client discounts kept separate from WIP write-downs, timers with return-only idle prompts, owner workbench benchmarks and target bills, and sign-in seats so a staff seat opens a self-only time view. Invoices print the firm name and details, a date of service, and readable line labels.
- Loopback Invoices panel: numbered invoice list (`INV-YYYY-NNNN`), client-ready preview with hours, rates, amounts, and payment terms, Print / Save PDF, and CSRF-protected generate-from-unbilled-WIP (`GET/POST /api/invoices`, `GET /api/invoice/:id/html`). Chrome `Origin: null` form posts are accepted when `Sec-Fetch-Site: same-origin` or Referer matches, alongside the CSRF token.
- Embedded Infinite Systems LLC production Ed25519 license verification key, zero-config offline `stb license status|activate|deactivate`, PII-free `license-activation.json` persistence, and a loopback License & Updates panel with CSRF-protected `GET/POST/DELETE /api/license`. `--public-key-file` and `SOVEREIGN_LICENSE_PUBLIC_KEY` still override the embedded key for tests and air-gapped custom keys.
- Shared `entity-profile.json` (`sovereign.entity-profile.v1`) fail-closed reader/importer for `legalName`, `dbaName`, `ein`, `entityType`, `fiscalYearEnd`, `accountingMethod`, `address`, `phone`, and `email`. CLI: `stb profile import <path>`, `stb init --entity-profile <path>`, and `stb client add --entity-profile <path>`. The local UI loads firm metadata from the imported profile and masks EIN/TIN to `**-***XXXX`.
- Loopback UI launcher hardening: `stb ui --host 127.0.0.1 --port --open/--no-open` binds loopback-only and opens a browser with detached `spawn` (`shell: false`) on Ubuntu, macOS, and Windows.

- First-class year-scoped client billing files with optional `clientId` / `engagementId` linking, deterministic `listClientBillingFiles` / `listClientYears` queries, and idempotent `rolloverClientBillingYear` / `rolloverClientBillingFile`. Rollover carries the active client profile, standard rate cards, active recurring engagements, ending trust/retainer balances as next-year opening balances, open AR, and unbilled WIP, with an explicit audit trail. Billed WIP and realization counters reset to `0`. Prior-year files stay immutable.
- Lossless additive schema migration for stored billing client files and ledgers that preserves unknown fields across version updates for client-to-CPA handoff.
- Deterministic SHA-256 client-binder archive (`sovereign.time-billing.client-archive.v1`) with per-artifact digests, a manifest checksum, and fail-closed `verifyClientBillingArchive` tamper rejection.
- Structured Keep-a-Changelog sections (`Features`, `Bug fixes`, `Tax-law updates`), offline `stb check-update --changelog/--manifest` multi-version deltas, and a dismissible first-launch What's New state helper that refuses vault/secret paths. Update checks remain strictly user-initiated with zero background phone-home.
- Recurring monthly/quarterly fixed-fee retainers and subscriptions (`stb retainer`), evergreen retainer auto-replenishment when client trust drops below a floor (`stb evergreen`), and progress-billing budget-vs-actual realization (`stb progress`). All amounts are integer cents.
- Firm utilization, billing realization, collection realization, client/engagement gross margin, and unbilled WIP aging (0-30 / 31-60 / 61-90 / 90+) via `computeFirmAnalytics` and `stb analytics` with JSON, CSV, and print-ready HTML export.
- Formal monthly IOLTA three-way trust reconciliation (`stb trust statement` / `stb trust reconcile`) verifying adjusted bank balance, trust book ledger, and the sum of client sub-ledgers to the exact cent. Out-of-balance reports fail closed (`TRUST_OUT_OF_BALANCE`) and export CSV/HTML.
- Zero-PII Support Info: `support-info [--json] [--license-file <path> --public-key-file <path>]` prints app, exact package version, short build SHA, tax/rules pack version, entitlement tier, license type, entitled-through date, and OS/arch/Node only. The local Web UI gains a collapsed **Support Info** panel with **Copy Support Info** and an `mailto:support@infinitesystems.org` link carrying only that header. No telemetry, no network calls.
- Offline Ed25519 license entitlement support (`src/support/licensing.ts`): verifies `SOV1.<payload>.<signature>` keys and reads `license_type`, `entitled_through`, and `snapshot_branch`; `isVersionEntitled(releaseDate, releaseSemver, entitlement)` allows releases dated on or before `entitled_through` plus critical patches on the same `major.minor` branch. The account email inside a signed key is never copied into Support Info.
- Flagship Design System for the loopback-only Web UI (`stb ui`): Dark Obsidian default with a Crisp Paper-Light toggle persisted in `localStorage` (applied before first paint), `tabular-nums` figures, the original 4-pointed Sovereign Crown emblem, and a `Ctrl+K` / `Cmd+K` quick-jump palette with keyboard navigation.
- Showcase panels: Unified Timeline with live timers, passive capture, sessions suspended by 1-click Interrupt, and carve-out history; Owner WIP Billing Workbench with prior-year billed, annual % bump, target fee, scope tags, held WIP, and WIP write-ups/write-downs shown separately from commercial client discounts; Staff Time & Pay Isolation tiers, owner snooping-anomaly review, and a Workstation Audit Log with a header indicator for hash-chain validity and workstation attribution.
- Replayable interactive onboarding tutorial: step-by-step spotlight tour (Next / Back / Skip, arrow keys, Esc) with "try it" checkpoints, auto-starts once per browser, and a persistent **Replay Tutorial** button in the header.
- Strict self-only staff time and compensation isolation (`src/domain/access-control.ts`, `access-wip.ts`, `access-policy.ts`): seat roles and staff identity are resolved from a persisted seat registry, never from caller claims. `staff`/`bookkeeper`/`preparer` seats see only their own time entries and summary; `reviewer`/`senior`/`manager` seats see team hours, dates, codes, and memos on assigned engagements with `costRateCents`, `costCents`, `costRateCentsPerHour`, and margin fields omitted; only `owner`/`partner`/`payroll_admin` see firm-wide timesheets, cost rates, and realization reports. Enforced on `stb access ...`, on legacy `time list` / `staff list` / `wip staff` once any seat is registered, and on `/api/access/*`.
- Workstation attribution on the SHA-256 hash-chained audit log: events can record a sanitized `workstation` (caller-supplied or local `os.hostname()`), `clientId`, `targetStaffId`, and `actorStaffId`, bound into the row hash. Legacy rows keep their original hash preimage, so existing chains still verify. Access checks record `access:view`, `access:export`, and `access:denied`.
- `detectAccessAnomalies` flags cross-staff snooping attempts, repeated denied access (default 3), and denials spread across multiple workstations for owner review (`stb access anomalies`, `GET /api/access/anomalies`).
- 1-click scoped elevation requests (`requestAccessElevation`, approve with `session` | `24h` | `engagement` | `permanent`, or deny), with self-approval blocked and a full audit trail. Session grants end on `session-end` and are capped at 12 hours.

### Bug fixes
- Package `engines.node` is `>=22.12.0` so Node 22 LTS installs no longer fail with `EBADENGINE`.
- Client-binder archive masking and `verifyClientBillingArchive` recursively mask nested objects and arrays under sensitive keys, scrub spaced/dotted SSNs and 12-digit free-text account numbers, and treat IBAN plus state registration identifiers as sensitive.
- Shared `entity-profile.json` follows the canonical `sovereign.entity-profile.v1` contract: `schemaVersion`, alias reads, underscore `entityType` enum, EIN normalization, string or structured addresses, state registrations, unknown-key preservation, and last-four masking (`**-***6789`, `****7766`).
- Client-binder archive masking and `verifyClientBillingArchive` now treat bare `routing`/`account` keys, `acctNumber`, `aba`, `acct_no`/`account_no`, plural sensitive arrays, numeric identifier values, and SSN/EIN patterns embedded in free-text strings as sensitive (P1-4).
- Repeat YoY rollover looks up the target file by `fileId` and `clientId`; a cross-client `fileId` collision fails closed with `STATE_CONFLICT` and never returns another client's file.
- Client-file snapshots copy only rate cards whose `clientId` matches the target client, excluding other clients and untagged overrides. Firm default rates stay on `settings.firmDefaultRateCents`.
- Archive export and YoY rollover keep only inner records whose `clientId` matches the file owner, so foreign or untagged rows cannot leak or rewrite opening trust balances.
- Client-binder archives recursively mask tax identifiers and bank routing/account numbers across camelCase, PascalCase, and snake_case field names; `verifyClientBillingArchive` rejects any remaining unmasked value.
- YoY rollover carries unpaid and partially paid approved invoices, unbilled time/expense WIP, and payments applied to those open invoices, without copying settled items.
- Exporting a client-binder archive for an unknown `clientId` returns `NOT_FOUND`.
- Client-file snapshots include `clientId`-scoped payments so AR and cash-receipt history stay complete.
- Fixed-fee engagement invoices bill due milestones (and expenses/adjustments) without also charging measured hourly time, so Spec E S7-04 billing realization is `6316` bps on `12000 / 19000` rather than `16316` bps from double-billing.
- Evergreen replenishment evaluates the client available trust balance when every trust posting is untagged, including deposits stored with a null/empty engagement tag, and opens a request when that balance is below the floor.
- Billing realization now uses net billed revenue after issued credit memos (`billedCents / standardWipCents`), so a 10% credit reports `9000` bps instead of `10000` bps.
- Effective hourly rate is `null` (not `0`) when billed/worked hours are `0`, distinguishing zero-hour engagements from `$0.00/hr` work.
- Untagged/unallocated trust deposits no longer mask an engagement evergreen floor once the client has any engagement-tagged trust; per-engagement balances ignore unallocated funds.
- `markReplenishmentInvoicePaid` now writes the matching payment record so replenishment A/R and cash receipts stay reconciled. Trust-replenishment payments are omitted from operating GL cash journals because the IOLTA deposit already records trust cash.
- Firm analytics billed revenue now deducts invoice `creditCents`, matching WIP net-billed math, so credits and write-downs cannot overstate billed totals.
- Engagement and client margins subtract unbilled hard costs (disbursements/expenses). Effective realization (`collectedCents / standardWipCents`, basis points) and effective hourly rate (`collectedCents / workedHours`, `null` when hours are 0) are reported on `computeFirmAnalytics`.
- IOLTA outstanding checks carry per-check issue dates and flag `>90` day warnings and `>180` day stale/escheatment review relative to the statement date.
- Trust bank service charges are absorbed only from the firm IOLTA operating buffer and fail closed if the buffer is insufficient or any client principal would fall below zero.
- `verifyTrustInvariants()` and three-way reconciliation evaluate trust activity as-of `statementDate`, ignoring post-statement postings.
- Evergreen retainer floors are evaluated per engagement when that engagement has its own trust allocation, so a surplus on another matter cannot mask a breach.
- Split-percentage invoice allocation uses largest-remainder penny assignment so shares always sum to the exact integer-cent invoice total.

### Tax-law updates
- None in this release. Time, WIP, invoicing, and IOLTA trust math stay independent of annual income-tax table packs.

### Limits
- Timer start/stop, interrupt, carve-out, workbench write-downs, and access-seat administration remain on the audited CLI and `/api/access/*` surfaces. Core setup, manual time, invoice issue, payments, and trust posting are available in the local UI.
- Theme and tutorial preferences are stored per browser profile in `localStorage`; if storage is blocked the UI keeps the Dark Obsidian default and simply reopens the tutorial.
- Isolation is enforced by the application query surfaces (CLI scoped commands, HTTP API). Anyone with direct filesystem read access to `ledger.json` can still read raw data; OS file permissions remain the boundary there.
- Seat identity on the local HTTP API is the `x-stb-seat-id` header resolved against the registry. It prevents role spoofing but is not a cryptographic login; the server stays bound to 127.0.0.1.
- Before any seat is registered, legacy unscoped commands and dashboard routes keep their previous single-operator behavior.

## [0.2.0] - 2026-12-27

- Clean Alpha release. Includes invoices list, preview, and WIP generate wired into the local UI and the Wave 1-3 fresh-buyer fixes.

## [0.1.0] - 2026-12-25

### Features
- Standalone zero-runtime-dependency Time, WIP, Billing, Retainer/Trust (IOLTA), and AR engine.
- `sovereign.module.v1` bolt-in manifest (`sovereign.time-billing.v1`) with non-destructive `time-billing/` storage and Firm Server RBAC + segregation-of-duties compatibility.
- Hierarchical staff rate overrides, live timers, expenses, fixed-fee milestones, WIP write-ups/write-downs, staff utilization/realization, and client profitability rollups.
- Single & batch invoicing, print/PDF-ready HTML invoice renderer with 4-pointed Sovereign Crown SVG emblem, payment application, credit memos, 30/60/90/120+ AR aging buckets, and client statements.
- Segregated Client Trust / IOLTA subledgers enforcing zero commingling, non-negative balances, and approved-invoice-only trust-to-operating transfers.
- Balanced double-entry GL sync (`sovereign.gl-sync.v1`) with SHA-256 idempotency keys and formula-injection-safe CSV export.
- Standalone CLI (`stb`) and local Web UI (`127.0.0.1`), manual `check-update`, offline >90-day build-age hint, and interactive Star/Feedback links.

### Bug fixes
- None in the initial public release.

### Tax-law updates
- None. This engine does not ship income-tax table packs.
