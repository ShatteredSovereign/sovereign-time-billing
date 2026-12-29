/**
 * Reproducible performance benchmark for sovereign-time-billing.
 * Runs 50 clients, 100 engagements, 2,500 time entries, batch invoicing,
 * AR aging, segregated IOLTA trust transfers, and balanced double-entry GL sync.
 */
import assert from 'node:assert/strict';
import {
  addClient, addEngagement, addStaff, addTimeEntry, approveInvoice,
  batchGenerateInvoices, computeArAging, computeStaffMetrics, createEmptyLedger,
  createStandaloneContext, generateGlJournalEntries, recordTrustDeposit,
  transferTrustToOperating, verifyAuditChain, verifyTrustInvariants,
} from '../dist/index.js';

const t0 = performance.now();
const ledger = createEmptyLedger();
const ctx = createStandaloneContext();
addStaff(ledger, { id: 's1', name: 'Partner A', title: 'Partner', standardRateCents: 35000, costRateCents: 12000 });
let entryIdx = 0;
const baseUtc = Date.UTC(2025, 0, 1);
for (let c = 1; c <= 50; c += 1) {
  addClient(ledger, { id: `c${c}`, name: `Client ${c}` });
  recordTrustDeposit(ledger, { clientId: `c${c}`, date: '2026-01-05', amountCents: 500_000, reference: `DEP-${c}`, memo: 'Retainer' }, ctx);
  for (let e = 1; e <= 2; e += 1) {
    const engId = `e-${c}-${e}`;
    addEngagement(ledger, { id: engId, clientId: `c${c}`, name: `Eng ${c}-${e}`, type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    for (let t = 0; t < 25; t += 1) {
      const dayNum = Math.floor(entryIdx / 8);
      entryIdx += 1;
      const date = new Date(baseUtc + dayNum * 86_400_000).toISOString().slice(0, 10);
      addTimeEntry(ledger, { staffId: 's1', engagementId: engId, date, minutes: 60, description: `Task ${t}` });
    }
  }
}
const invs = batchGenerateInvoices(ledger, '2026-02-15', '2026-03-17', ctx);
for (const inv of invs) approveInvoice(ledger, inv.id, ctx);
for (let c = 1; c <= 50; c += 1) {
  const inv = invs.find((i) => i.clientId === `c${c}`);
  if (inv) transferTrustToOperating(ledger, { clientId: `c${c}`, invoiceId: inv.id, date: '2026-02-20', amountCents: 100_000, reference: `TR-${c}` }, ctx);
}
const aging = computeArAging(ledger, '2026-05-01');
const metrics = computeStaffMetrics(ledger);
const gl = generateGlJournalEntries(ledger);
const elapsedMs = Number((performance.now() - t0).toFixed(2));
const rssMb = Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1));
const entriesPerSec = Math.round((ledger.timeEntries.length / Math.max(elapsedMs, 1)) * 1000);

assert.equal(invs.length, 100);
assert.equal(aging.length, 50);
assert.equal(metrics.length, 1);
assert.equal(verifyTrustInvariants(ledger).ok, true);
assert.equal(verifyAuditChain(ledger), true);

console.log(JSON.stringify({
  clients: 50,
  engagements: 100,
  timeEntries: ledger.timeEntries.length,
  invoices: invs.length,
  glEntries: gl.length,
  elapsedMs,
  entriesPerSec,
  rssMb,
}, null, 2));
