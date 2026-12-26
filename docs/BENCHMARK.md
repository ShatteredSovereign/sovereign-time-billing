# Benchmarks

Measured on Node.js 24 via `npm run benchmark` (`scripts/benchmark.mjs`):

| Workload | Metric | Measured Result |
| --- | --- | ---: |
| 50 clients, 100 engagements, 2,500 time entries, 100 batch invoices, 50 trust transfers, 200 GL entries | Total wall time | 45.28 ms |
| Time-entry + invoicing + GL pipeline | Throughput | 55212 entries/sec |
| Full pipeline peak memory | Peak RSS | 77.6 MB |
| Trust/IOLTA zero-commingling + audit hash chain verification | Integrity | PASS (100%) |

Reproduce locally:

```bash
npm run build
npm run benchmark
```
