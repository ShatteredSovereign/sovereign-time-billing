/**
 * Stress & benchmark test: 50 clients, 100 engagements, 2,500 time entries across 25 staff,
 * batch invoicing, AR aging, trust ledger, and balanced double-entry GL sync.
 */
import assert from 'node:assert/strict';
import {
  addClient, addEngagement, addStaff, addTimeEntry, approveInvoice,
  batchGenerateInvoices, computeArAging, createEmptyLedger, createStandaloneContext,
  generateGlJournalEntries, recordTrustDeposit, transferTrustToOperating,
  verifyAuditChain, verifyTrustInvariants,
} from '../dist/index.js';

const t0 = performance.now();
const ledger = createEmptyLedger();
const ctx = createStandaloneContext();
for (let s = 1; s <= 25; s += 1) {
  addStaff(ledger, { id: `s${s}`, name: `Staff ${s}`, title: 'Partner', standardRateCents: 35000, costRateCents: 12000 });
}
for (let c = 1; c <= 50; c += 1) {
  addClient(ledger, { id: `c${c}`, name: `Client ${c}` });
  recordTrustDeposit(ledger, { clientId: `c${c}`, date: '2026-01-05', amountCents: 500_000, reference: `DEP-${c}`, memo: 'Retainer' }, ctx);
  for (let e = 1; e <= 2; e += 1) {
    const engId = `e-${c}-${e}`;
    addEngagement(ledger, { id: engId, clientId: `c${c}`, name: `Eng ${c}-${e}`, type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    const staffId = `s${((c - 1) % 25) + 1}`;
    for (let t = 0; t < 25; t += 1) {
      const day = String(t + 1).padStart(2, '0');
      addTimeEntry(ledger, { staffId, engagementId: engId, date: `2026-01-${day}`, minutes: 60, description: `Task ${t}` });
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
const gl = generateGlJournalEntries(ledger);
assert.equal(invs.length, 100);
assert.equal(aging.length, 50);
assert.equal(verifyTrustInvariants(ledger).ok, true);
assert.equal(verifyAuditChain(ledger), true);
for (const je of gl) assert.equal(je.totalDebitsCents, je.totalCreditsCents);

const elapsedMs = Math.round(performance.now() - t0);
const memMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
console.log(`stress: PASS — 2,500 time entries, 100 invoices, ${gl.length} GL entries in ${elapsedMs}ms (RSS ${memMb}MB)`);
