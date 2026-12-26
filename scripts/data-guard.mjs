/**
 * Verifies no personal/client ledger data or secrets are committed in the repository.
 */
import { existsSync } from 'node:fs';
const forbidden = ['.sovereign-time-billing/ledger.json', '.env'];
for (const f of forbidden) {
  if (existsSync(f)) {
    console.error(`Data guard failed: forbidden file present: ${f}`);
    process.exit(1);
  }
}
console.log('data-guard: clean');
