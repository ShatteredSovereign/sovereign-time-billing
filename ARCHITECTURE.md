# Architecture

`sovereign-time-billing` is structured into five clean layers with zero circular imports and zero runtime dependencies:

- `src/core/`: Exact integer-cent money arithmetic, strict validators, formula-safe CSV encoder, and hardened atomic filesystem I/O.
- `src/module-contract/`: `sovereign.module.v1` manifest (`sovereign.time-billing.v1`), non-destructive `time-billing/` directory resolver, and `sovereign-accounting` Firm Server RBAC + segregation-of-duties rules.
- `src/domain/`: Deep domain modules for engagements, rate hierarchy, timers/time/expenses, WIP & realization, recurring retainers and progress billing, firm analytics, invoicing & AR aging, segregated IOLTA trust accounting with three-way reconciliation, hash-chained audit log, and balanced double-entry GL sync (`sovereign.gl-sync.v1`).
- `src/client/`: Year-scoped client billing files, idempotent YoY rollover, lossless additive migration, and SHA-256 client-binder archives (`sovereign.time-billing.client-archive.v1`).
- `src/ui/`: Sovereign dark-obsidian Web UI renderer with 4-pointed Crown SVG emblem and loopback-only HTTP server (`--host` restricted to `127.0.0.1` / `::1`).
- `src/cli/`: Standalone `stb` CLI, shared `entity-profile.json` import, offline >90-day build-age hint, manual `check-update` (npm or local changelog/manifest delta), dismissible What's New state, and interactive Star/Feedback links.
- `src/support/`: Shared `sovereign.entity-profile.v1` reader, EIN/TIN masking, licensing, Support Info, and changelog helpers.
