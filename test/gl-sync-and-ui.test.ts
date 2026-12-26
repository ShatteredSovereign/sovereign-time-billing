import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  GL_SYNC_CONTRACT,
  TimeBillingError,
  addClient,
  addEngagement,
  addExpense,
  addStaff,
  addTimeEntry,
  approveInvoice,
  createEmptyLedger,
  createStandaloneContext,
  decideWipAdjustment,
  exportGlJournalCsv,
  generateEngagementInvoice,
  generateGlJournalEntries,
  issueCreditMemo,
  loadLedger,
  proposeWipAdjustment,
  recordPayment,
  recordTrustDeposit,
  recordTrustDisbursement,
  saveLedger,
  startTimeBillingServer,
  transferTrustToOperating,
  verifyAuditChain,
} from '../src/index.ts';

const ownerCtx = createStandaloneContext('Sovereign CPAs', 2026);

describe('GL double-entry sync, audit chain, persistence, and standalone local Web UI', () => {
  it('generates balanced double-entry GL payloads with deterministic idempotency keys and detects audit tampering', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-gl-'));
    try {
      const ledger = createEmptyLedger();
      addClient(ledger, { id: 'c1', name: 'Coastal Energy' });
      addStaff(ledger, { id: 's1', name: 'Dana CPA', title: 'Partner', standardRateCents: 30000, costRateCents: 10000 });
      addEngagement(ledger, { id: 'e1', clientId: 'c1', name: '2026 Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
      addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 120, description: 'Prep' });
      addExpense(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', category: 'fee', amountCents: 2500, description: 'Filing' });
      const adj = proposeWipAdjustment(ledger, { engagementId: 'e1', date: '2026-03-02', deltaCents: 5000, reason: 'scope-creep', memo: 'Extra state' }, ownerCtx);
      decideWipAdjustment(ledger, adj.id, 'approved', ownerCtx);

      recordTrustDeposit(ledger, { clientId: 'c1', date: '2026-03-01', amountCents: 50000, reference: 'DEP-1', memo: 'Retainer' }, ownerCtx);
      const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-10', dueDate: '2026-04-09' }, ownerCtx);
      approveInvoice(ledger, inv.id, ownerCtx);
      transferTrustToOperating(ledger, { clientId: 'c1', invoiceId: inv.id, date: '2026-03-12', amountCents: 30000, reference: 'TR-1' }, ownerCtx);
      recordPayment(ledger, { invoiceId: inv.id, date: '2026-03-13', amountCents: 20000, method: 'wire', reference: 'WIRE-2' }, ownerCtx);
      issueCreditMemo(ledger, { invoiceId: inv.id, date: '2026-03-14', amountCents: 2500, reason: '=Courtesy' }, ownerCtx);
      recordTrustDisbursement(ledger, { clientId: 'c1', date: '2026-03-15', amountCents: 5000, type: 'refund', reference: 'REF-1', memo: 'Refund' }, ownerCtx);

      const gl1 = generateGlJournalEntries(ledger);
      const gl2 = generateGlJournalEntries(ledger);
      assert.equal(gl1.length, 6); // invoice + wire payment + credit-memo + deposit + transfer + refund
      for (let i = 0; i < gl1.length; i += 1) {
        assert.equal(gl1[i]?.contract, GL_SYNC_CONTRACT);
        assert.equal(gl1[i]?.totalDebitsCents, gl1[i]?.totalCreditsCents);
        assert.equal(gl1[i]?.idempotencyKey, gl2[i]?.idempotencyKey);
      }

      const csv = exportGlJournalCsv(gl1);
      assert.ok(csv.includes('IdempotencyKey') && csv.includes('Client Trust Cash (IOLTA)'));

      // Persistence & audit chain verification
      assert.equal(verifyAuditChain(ledger), true);
      saveLedger(dir, ledger);
      const reloaded = loadLedger(dir);
      assert.equal(reloaded.invoices.length, 1);
      assert.equal(verifyAuditChain(reloaded), true);

      // Start standalone local Web UI on 127.0.0.1 and test all routes
      const { server, url } = await startTimeBillingServer({ dataDir: dir, companyName: 'Sovereign CPAs', port: 0 });
      try {
        const dash = await fetch(url);
        assert.equal(dash.status, 200);
        assert.equal(dash.headers.get('x-frame-options'), 'DENY');
        const dashHtml = await dash.text();
        assert.ok(dashHtml.includes('sov-emblem') && dashHtml.includes('sovereign.time-billing.v1'));

        const manifestRes = await fetch(`${url}/api/manifest`);
        assert.equal((await manifestRes.json() as { moduleContractTag: string }).moduleContractTag, 'sovereign.time-billing.v1');

        const sumRes = await fetch(`${url}/api/summary?asOf=2026-04-01`);
        const summary = await sumRes.json() as { trustInvariants: { ok: boolean }; auditChainValid: boolean };
        assert.equal(summary.trustInvariants.ok, true);
        assert.equal(summary.auditChainValid, true);

        const glRes = await fetch(`${url}/api/gl-export`);
        assert.equal((await glRes.json() as unknown[]).length, 6);

        const invHtmlRes = await fetch(`${url}/api/invoice/${inv.id}/html`);
        assert.equal(invHtmlRes.status, 200);
        assert.ok((await invHtmlRes.text()).includes(inv.invoiceNumber));

        const missingInv = await fetch(`${url}/api/invoice/nope/html`);
        assert.equal(missingInv.status, 404);
        const notFound = await fetch(`${url}/nope`);
        assert.equal(notFound.status, 404);
        const methodNotAllowed = await fetch(url, { method: 'POST' });
        assert.equal(methodNotAllowed.status, 405);
      } finally {
        await new Promise((r) => server.close(r));
      }

      // Tamper with audit chain -> must fail verification
      (reloaded.auditLog[0] as { action: string }).action = 'tampered';
      assert.equal(verifyAuditChain(reloaded), false);

      // Corrupt schema on disk -> must fail closed
      writeFileSync(join(dir, 'ledger.json'), '{"schemaVersion":"9.9.9"}');
      assert.throws(() => loadLedger(dir), (e: unknown) => e instanceof TimeBillingError && e.code === 'STORAGE_CORRUPT');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
