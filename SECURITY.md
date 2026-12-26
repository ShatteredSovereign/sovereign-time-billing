# Security Policy

## Reporting a Vulnerability

Please report security vulnerabilities privately via GitHub Security Advisories:
https://github.com/ShatteredSovereign/sovereign-time-billing/security/advisories/new

Do not open public issues for undisclosed security vulnerabilities. We acknowledge private reports within 48 hours.

## Security Design

- **Zero runtime dependencies** and **zero telemetry** (no outbound network calls except explicit user-invoked `stb check-update`).
- **Loopback-only Web UI** strictly bound to `127.0.0.1` with `X-Frame-Options: DENY` and `X-Content-Type-Options: nosniff`.
- **Filesystem hardening**: `realpath` root containment, cross-platform symlink rejection (`lstat` + `O_NOFOLLOW` + `fstat`), atomic temp-file + `fsync` + rename persistence, and prototype-pollution blocking on JSON parse.
- **Spreadsheet safety**: RFC-4180 CSV export neutralizes leading formula triggers (`=`, `+`, `-`, `@`, `\t`, `\r`).
- **Trust / IOLTA invariants**: Fail-closed zero-commingling and non-negative balance enforcement.
