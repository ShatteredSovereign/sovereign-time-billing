# Contributing

1. Fork the repository and create a feature branch.
2. Run `npm run verify` (typecheck, ESLint with zero warnings, data-guard, >= 95% line / >= 90% branch coverage, build, and standalone smoke test).
3. Ensure `npx sovereign-repo-standard pr-gate . --strict` scores 100/100 with 0 warnings and `npx sovereign-repo-guardrails audit` reports 0 findings.
4. Open a pull request describing the change and tests.
