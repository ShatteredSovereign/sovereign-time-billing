# Changelog

All notable changes to `sovereign-time-billing` are documented here.

## [0.1.0] - 2026-12-25

### Added
- Standalone zero-runtime-dependency Time, WIP, Billing, Retainer/Trust (IOLTA), and AR engine.
- `sovereign.module.v1` bolt-in manifest (`sovereign.time-billing.v1`) with non-destructive `time-billing/` storage and Firm Server RBAC + segregation-of-duties compatibility.
- Hierarchical staff rate overrides, live timers, expenses, fixed-fee milestones, WIP write-ups/write-downs, staff utilization/realization, and client profitability rollups.
- Single & batch invoicing, print/PDF-ready HTML invoice renderer with 4-pointed Sovereign Crown SVG emblem, payment application, credit memos, 30/60/90/120+ AR aging buckets, and client statements.
- Segregated Client Trust / IOLTA subledgers enforcing zero commingling, non-negative balances, and approved-invoice-only trust-to-operating transfers.
- Balanced double-entry GL sync (`sovereign.gl-sync.v1`) with SHA-256 idempotency keys and formula-injection-safe CSV export.
- Standalone CLI (`stb`) and local Web UI (`127.0.0.1`), manual `check-update`, offline >90-day build-age hint, and interactive Star/Feedback links.
