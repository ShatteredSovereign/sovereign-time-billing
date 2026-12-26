import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TimeBillingError,
  addClient,
  addEngagement,
  addStaff,
  addTimeEntry,
  approveInvoice,
  batchGenerateInvoices,
  buildClientStatement,
  computeArAging,
  createEmptyLedger,
  createStandaloneContext,
  generateEngagementInvoice,
  getClientTrustBalanceCents,
  getTotalTrustLiabilityCents,
  issueCreditMemo,
  recordPayment,
  recordTrustDeposit,
  recordTrustDisbursement,
  renderInvoiceHtml,
  transferTrustToOperating,
  verifyTrustInvariants,
} from '../src/index.ts';

const ownerCtx = createStandaloneContext('Test Firm', 2026);

describe('invoicing, AR aging 30/60/90/120+, and adversarial Trust/IOLTA invariants', () => {
  it('handles batch invoicing, HTML rendering, payments, credit memos, AR aging buckets, and client statements', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Alpha Corp', email: 'ap@alpha.test' });
    addClient(ledger, { id: 'c2', name: 'Beta LLC' });
    addStaff(ledger, { id: 's1', name: 'Pat CPA', title: 'Partner', standardRateCents: 30000, costRateCents: 10000 });
    addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Audit', type: 'audit', billingModel: 'hourly', taxYear: 2026 });
    addEngagement(ledger, { id: 'e2', clientId: 'c2', name: 'Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });

    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-01-05', minutes: 60, description: 'Jan work' });
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e2', date: '2026-01-05', minutes: 120, description: 'Tax prep' });

    const batch = batchGenerateInvoices(ledger, '2026-01-10', '2026-01-20', ownerCtx);
    assert.equal(batch.length, 2);
    for (const inv of batch) approveInvoice(ledger, inv.id, ownerCtx);

    const inv1 = batch[0]!;
    const inv2 = batch[1]!;

    // Render print/PDF-ready HTML invoice with 4-pointed Sovereign Crown SVG
    const html = renderInvoiceHtml(inv1, ledger.clients[0]!, 'Tolbert CPAs');
    assert.ok(html.includes('sov-emblem') && html.includes('INV-2026-0001') && html.includes('$300.00'));

    // Partial payment + credit memo + overpayment rejection
    recordPayment(ledger, { invoiceId: inv1.id, date: '2026-01-25', amountCents: 10000, method: 'ach', reference: 'ACH-1' }, ownerCtx);
    issueCreditMemo(ledger, { invoiceId: inv1.id, date: '2026-01-26', amountCents: 5000, reason: 'Adjustment' }, ownerCtx);
    assert.throws(
      () => recordPayment(ledger, { invoiceId: inv1.id, date: '2026-01-27', amountCents: 99999, method: 'ach', reference: 'OVER' }, ownerCtx),
      TimeBillingError,
    );

    // Aging across all buckets
    const agingCurrent = computeArAging(ledger, '2026-01-20');
    assert.equal(agingCurrent[0]?.currentCents, 15000);
    const aging30 = computeArAging(ledger, '2026-02-10');
    assert.equal(aging30[0]?.days1To30Cents, 15000);
    const aging60 = computeArAging(ledger, '2026-03-10');
    assert.equal(aging60[0]?.days31To60Cents, 15000);
    const aging90 = computeArAging(ledger, '2026-04-10');
    assert.equal(aging90[0]?.days61To90Cents, 15000);
    const aging120 = computeArAging(ledger, '2026-05-10');
    assert.equal(aging120[0]?.days91To120Cents, 15000);
    const agingOver120 = computeArAging(ledger, '2026-06-15');
    assert.equal(agingOver120[0]?.daysOver120Cents, 15000);
    assert.equal(agingOver120[1]?.daysOver120Cents, 60000);

    const stmt = buildClientStatement(ledger, 'c1', '2026-02-01');
    assert.equal(stmt.totalBilledCents, 30000);
    assert.equal(stmt.totalPaidCents, 10000);
    assert.equal(stmt.totalCreditCents, 5000);
    assert.equal(stmt.balanceDueCents, 15000);
    assert.equal(inv2.balanceCents, 60000);
  });

  it('adversarially enforces segregated Trust/IOLTA zero-commingling and non-negative balance invariants', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'alice', name: 'Alice Holdings' });
    addClient(ledger, { id: 'bob', name: 'Bob Ventures' });
    addStaff(ledger, { id: 's1', name: 'CPA', title: 'Partner', standardRateCents: 20000, costRateCents: 8000 });
    addEngagement(ledger, { id: 'e-alice', clientId: 'alice', name: 'Alice Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    addEngagement(ledger, { id: 'e-bob', clientId: 'bob', name: 'Bob Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });

    // Alice deposits $1,000; Bob deposits $0
    recordTrustDeposit(ledger, { clientId: 'alice', date: '2026-02-01', amountCents: 100000, reference: 'WIRE-A', memo: 'Retainer' }, ownerCtx);
    assert.equal(getClientTrustBalanceCents(ledger, 'alice'), 100000);
    assert.equal(getClientTrustBalanceCents(ledger, 'bob'), 0);

    // ADVERSARIAL 1: Bob cannot disburse or refund $1 even though firm IOLTA holds $1,000 of Alice's money!
    assert.throws(
      () => recordTrustDisbursement(ledger, { clientId: 'bob', date: '2026-02-02', amountCents: 100, type: 'refund', reference: 'REF-B', memo: 'Steal' }, ownerCtx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'TRUST_INSUFFICIENT',
    );

    // ADVERSARIAL 2: Alice cannot overdraw her own trust balance by even 1 cent!
    assert.throws(
      () => recordTrustDisbursement(ledger, { clientId: 'alice', date: '2026-02-02', amountCents: 100001, type: 'disbursement', reference: 'OVER', memo: 'Overdraw' }, ownerCtx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'TRUST_INSUFFICIENT',
    );

    // Create draft invoices for Alice and Bob
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e-alice', date: '2026-02-03', minutes: 120, description: 'Alice work' });
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e-bob', date: '2026-02-03', minutes: 60, description: 'Bob work' });
    const invAlice = generateEngagementInvoice(ledger, { engagementId: 'e-alice', issueDate: '2026-02-05', dueDate: '2026-03-05' }, ownerCtx);
    const invBob = generateEngagementInvoice(ledger, { engagementId: 'e-bob', issueDate: '2026-02-05', dueDate: '2026-03-05' }, ownerCtx);

    // ADVERSARIAL 3: Cannot transfer from trust against an UNAPPROVED (draft) invoice!
    assert.throws(
      () => transferTrustToOperating(ledger, { clientId: 'alice', invoiceId: invAlice.id, date: '2026-02-06', amountCents: 40000, reference: 'TR-DRAFT' }, ownerCtx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'STATE_CONFLICT',
    );

    approveInvoice(ledger, invAlice.id, ownerCtx);
    approveInvoice(ledger, invBob.id, ownerCtx);

    // ADVERSARIAL 4: Cannot use Alice's trust funds to pay Bob's approved invoice (zero commingling)!
    assert.throws(
      () => transferTrustToOperating(ledger, { clientId: 'alice', invoiceId: invBob.id, date: '2026-02-06', amountCents: 20000, reference: 'COMMINGLE' }, ownerCtx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'TRUST_COMMINGLING',
    );

    // ADVERSARIAL 5: Cannot transfer more than Alice's invoice balance!
    assert.throws(
      () => transferTrustToOperating(ledger, { clientId: 'alice', invoiceId: invAlice.id, date: '2026-02-06', amountCents: 50000, reference: 'OVER-INV' }, ownerCtx),
      TimeBillingError,
    );

    // Valid transfer for Alice's approved invoice ($400) + valid refund ($100)
    transferTrustToOperating(ledger, { clientId: 'alice', invoiceId: invAlice.id, date: '2026-02-06', amountCents: 40000, reference: 'TR-OK' }, ownerCtx);
    recordTrustDisbursement(ledger, { clientId: 'alice', date: '2026-02-07', amountCents: 10000, type: 'refund', reference: 'REF-A', memo: 'Partial refund' }, ownerCtx);

    assert.equal(getClientTrustBalanceCents(ledger, 'alice'), 50000);
    assert.equal(getTotalTrustLiabilityCents(ledger), 50000);
    assert.equal(verifyTrustInvariants(ledger).ok, true);
  });
});
