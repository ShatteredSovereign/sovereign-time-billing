<p align="center">
  <img src="media/icon.png" alt="Sovereign Crown Emblem" width="84" />
</p>

<h1 align="center">sovereign-time-billing</h1>

<p align="center">
  <strong>Local-first, zero-telemetry CPA firm &amp; solo-practice Time, WIP, Billing, Retainer/Trust (IOLTA), and AR Engine.</strong><br/>
  Works <strong>100% standalone</strong> (CLI <code>stb</code> + local Web UI + user-chosen data folder) and bolts cleanly into <code>sovereign-accounting</code> via <code>sovereign.module.v1</code>.
</p>

## Why

CPA firms and solo practitioners routinely pay $50–$120/seat/month for cloud time-and-billing tools that lock up engagement history, commingle retainer math, and force subscription fees just to track hours and send invoices. `sovereign-time-billing` is a zero-runtime-dependency TypeScript engine built with Grok Build that stores every record locally in an atomic, hash-chained ledger.

## Capabilities

- **100% Standalone or Bolted-In**: Run on its own with `stb` CLI + local Web UI (`127.0.0.1`) against any user-chosen `--data-dir`, or bolt directly into `sovereign-accounting` via `sovereign.module.v1` (`sovereign.time-billing.v1`). Toggling the module off never deletes `time-billing/` data on disk.
- **Engagements, Staff Rates & Time/Expenses**: Multi-client engagements (`tax`, `audit`, `advisory`, `bookkeeping`), hierarchical rate overrides (engagement > client > staff standard rate with effective dates), live start/stop timers, manual time entries, billable/non-billable expenses, and fixed-fee / progress-billing milestones.
- **WIP, Realization & Utilization**: Unbilled WIP ledger, write-up / write-down adjustments with mandatory reason codes and partner approval (RBAC + segregation of duties), staff utilization % and realization % metrics, and client profitability rollups.
- **Recurring Retainers, Subscriptions & Progress Billing**: Monthly/quarterly fixed-fee schedules, evergreen retainer auto-replenishment when trust drops below a floor, and milestone/progress budget-vs-actual realization — all in integer cents.
- **Firm Analytics**: Utilization % (billable / target capacity), billing realization % (net billed after credits / standard-rate WIP), collection realization % (collected / billed), effective realization % (collected / standard-rate WIP), effective hourly rate (collected / worked hours, `null` when hours are 0), client and engagement gross margin after credits and unbilled hard costs, and unbilled WIP aging (0-30 / 31-60 / 61-90 / 90+), exported as JSON, CSV, or print-ready HTML.
- **Single & Batch Invoicing + AR Aging**: Numbered invoices (`INV-YYYY-NNNN`), print/PDF-ready HTML invoice renderer with the 4-pointed Sovereign Crown emblem, payment application, credit memos, 30/60/90/120+ day AR aging buckets, and client statements.
- **Segregated Retainer & Trust / IOLTA Accounting**: Strict per-client subledgers enforcing **zero commingling** and **non-negative client trust balances**, with trust-to-operating transfers permitted only against an approved invoice belonging to the same client. Monthly three-way reconciliation verifies adjusted bank balance, trust book ledger, and client sub-ledgers to the exact cent as of the statement date, flags stale outstanding checks, absorbs bank fees only from the firm IOLTA buffer, and fails closed when out of balance.
- **Balanced Double-Entry GL Sync (`sovereign.gl-sync.v1`)**: Generates verified balanced double-entry journal payloads (Operating Cash `1000`, IOLTA Trust Cash `1050`, AR `1200`, Client Trust Liability `2100`, Professional Fees `4000`, Expense Reimbursements `4100`, WIP Adjustments `4900`) with deterministic SHA-256 idempotency keys and formula-injection-safe CSV export.

> **Source-Available for public code audit, math verification, and non-commercial evaluation.** This repository is part of Sovereign Suite, which is commercial software, not a free MIT npm package. For production or commercial use, get the official Sovereign Suite desktop installer and a license at https://infinitesystems.org.

## Quick Start (Standalone)

```bash
npm install
npm run build

# Initialize a local data folder
npx stb init --data-dir ./my-firm-data --entity-profile ./entity-profile.json

# Add client, staff, engagement, and log time
npx stb client add --id acme --name "Acme Manufacturing" --data-dir ./my-firm-data
npx stb profile import ./entity-profile.json --data-dir ./my-firm-data
npx stb staff add --id s1 --name "Alex CPA" --rate 250.00 --cost-rate 95.00 --data-dir ./my-firm-data
npx stb engagement add --id e1 --client acme --name "2026 Audit" --type audit --year 2026 --data-dir ./my-firm-data
npx stb time add --staff s1 --engagement e1 --date 2026-03-01 --minutes 120 --desc "Fieldwork" --data-dir ./my-firm-data

# Record client retainer deposit in segregated IOLTA trust, invoice, approve, and transfer earned fees
npx stb trust deposit --client acme --date 2026-03-01 --amount 1000.00 --ref WIRE-1 --data-dir ./my-firm-data
npx stb invoice create --engagement e1 --date 2026-03-15 --due 2026-04-14 --data-dir ./my-firm-data
npx stb gl-export --csv --data-dir ./my-firm-data

# Activate a purchased SOV1 license offline (no extra flags required)
npx stb license activate 'SOV1.<payload>.<signature>' --data-dir ./my-firm-data
npx stb license status --data-dir ./my-firm-data

# Launch the standalone local Web UI on 127.0.0.1
npx stb ui --host 127.0.0.1 --port 4310 --no-open --data-dir ./my-firm-data
```

## Flagship Web UI

`stb ui` serves a loopback-only (`127.0.0.1`) Flagship dashboard: Dark Obsidian by default with a Crisp Paper-Light toggle (remembered in `localStorage`), `tabular-nums`, the 4-pointed Sovereign Crown emblem, `Ctrl+K` quick jump, and a persistent **Replay Tutorial** button that reruns the interactive onboarding tour. A new practice can start empty: add staff, clients, billing codes, and engagements, save the firm details that print on invoices, log time or run a timer, review WIP, apply a write-down or client discount, generate and save an invoice, record a payment, and post trust/IOLTA activity without leaving the UI. After sign-in seats are saved, a staff seat opens a restricted view of that person's own time. Panels also showcase the unified Timeline with 1-click Interrupt / Carve-Out, the Owner WIP Billing Workbench (prior-year + annual % bump, scope tags, commercial discounts vs WIP write-downs), an **Invoices** list with client-ready preview and Print / Save PDF, generate-from-unbilled-WIP, and strict self-only Staff Time/Pay Isolation with the workstation-attributed audit log indicator. A **License & Updates** panel activates a `SOV1` key offline against the embedded Infinite Systems LLC public key, with CSRF protection and no background phone-home. Practice mutations, invoice generation, and license activation stay on the loopback UI with CSRF tokens; once access seats are registered the dashboard stays restricted to privileged seats. Saved practice records persist in the local data folder across restarts.

## Bolt-In Contract (`sovereign.module.v1`)

```ts
import { TIME_BILLING_MANIFEST, resolveModuleDataDir } from 'sovereign-time-billing/module';

console.log(TIME_BILLING_MANIFEST.contract);          // "sovereign.module.v1"
console.log(TIME_BILLING_MANIFEST.moduleContractTag); // "sovereign.time-billing.v1"
console.log(TIME_BILLING_MANIFEST.id);                // "time-billing"
```

## Verification & Benchmarks

```bash
npm run verify   # typecheck + lint + data-guard + test:coverage + build + smoke
npm run stress   # 50 clients, 100 engagements, 2,500 time entries, 100 invoices, 200 GL entries
```

## Zero-Telemetry Update Awareness

`sovereign-time-billing` never phones home on startup or in the background. Run `stb check-update` manually to check npm for a newer release, or `stb check-update --changelog CHANGELOG.md` for an offline multi-version Features / Bug fixes / Tax-law updates delta. `stb whats-new` records dismissible first-launch state in a non-vault file and refuses `.sovereign/vault`, `.vault`, and `.env` paths. Interactive terminals receive a single offline stderr hint only when a build is over 90 days old (suppressed in CI, pipes, `--json`, and `NO_UPDATE_NOTIFIER=1`).

## Known Limits

- Single-writer local JSON ledger (`ledger.json`) with atomic temp-file + fsync + rename; multi-user concurrent network writes require hosting behind `sovereign-accounting` Firm Server.
- Invoice PDF output is delivered as print-ready HTML (`@media print`); headless PDF rendering is intentionally left to the user's browser or OS print pipeline to preserve zero runtime dependencies.

## Part of Infinite Systems

This repository is the public, source-available source for time, WIP, billing, retainer and trust accounting. Infinite Systems also ships a desktop-first time and billing module with **BYOK AI**. You bring your own API key for a major AI provider when you want assisted help. Ledger math, WIP, invoicing, and trust accounting stay deterministic.

- [Desktop product page](https://infinitesystems.org/products/time-billing)
- [Live interactive browser sandbox](https://infinitesystems.org/demo/time-billing) (no signup required)
- [Full CPA workflow sandbox](https://infinitesystems.org/demo/cpa-workflow)
- [Scale x Module pricing](https://infinitesystems.org/pricing)
- [Companion open-source packages](https://infinitesystems.org/open-source)

## License

**Source-Available (Infinite Systems Commercial License)** — public and auditable for inspection and math verification; production/commercial use requires a Sovereign Suite license from https://infinitesystems.org.

Copyright (c) 2026 Infinite Systems, LLC. See [LICENSE](LICENSE).