# AGENTS.md

- Keep zero runtime dependencies (`dependencies` must remain empty).
- Represent all monetary values as safe integer cents; never use `parseFloat` or `toFixed` in money code.
- Preserve strict ESLint and `sovereign-repo-standard` caps: cyclomatic/cognitive <= 8, nesting <= 3, params <= 4, function LOC <= 42, file LOC <= 290, >= 90% branch coverage.
- Never weaken Trust/IOLTA zero-commingling or non-negative balance invariants.
- Run `npm run verify` before opening or updating any PR.
