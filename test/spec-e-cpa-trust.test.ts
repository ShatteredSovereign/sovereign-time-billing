import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TimeBillingError,
  absorbTrustBankFee,
  addClient,
  addEngagement,
  addEvergreenRetainer,
  addExpense,
  addStaff,
  addTimeEntry,
  allocateInvoiceSplitCents,
  approveInvoice,
  classifyStaleTrustChecks,
  clearTrustOutstandingCheck,
  computeFirmAnalytics,
  computeThreeWayTrustReconciliation,
  createEmptyLedger,
  createStandaloneContext,
  depositFirmTrustBuffer,
  generateEngagementInvoice,
  generateGlJournalEntries,
  getClientTrustBalanceCents,
  getEngagementTrustBalanceCents,
  getFirmTrustBufferCents,
  fulfillReplenishmentRequest,
  issueCreditMemo,
  recordPayment,
  recordTrustBankStatement,
  recordTrustDeposit,
  recordTrustDisbursement,
  recordTrustOutstandingCheck,
  scanEvergreenReplenishment,
  verifyTrustInvariants,
} from '../src/index.ts';

const ctx = createStandaloneContext('Test Firm', 2026);

function seedPractice(): ReturnType<typeof createEmptyLedger> {
  const ledger = createEmptyLedger();
  addClient(ledger, { id: 'c1', name: 'Acme' });
  addStaff(ledger, { id: 's1', name: 'Alex', title: 'Senior', standardRateCents: 20000, costRateCents: 8000, targetBillableMinutesPerMonth: 600 });
  addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
  return ledger;
}

describe('Spec E P0 analytics and margin accuracy', () => {
  it('deducts creditCents from billed revenue and never overstates billed totals', () => {
    const ledger = seedPractice();
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 120, description: 'Prep' });
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-10', dueDate: '2026-04-10' }, ctx);
    approveInvoice(ledger, inv.id, ctx);
    issueCreditMemo(ledger, { invoiceId: inv.id, date: '2026-03-11', amountCents: 5000, reason: 'Courtesy write-down' }, ctx);
    recordPayment(ledger, { invoiceId: inv.id, date: '2026-03-12', amountCents: 10000, method: 'ach', reference: 'ACH' }, ctx);
    const report = computeFirmAnalytics(ledger, '2026-03-12');
    assert.equal(report.billedCents, 35000);
    assert.equal(report.clients[0]?.billedCents, 35000);
    assert.equal(report.engagements[0]?.billedCents, 35000);
    assert.equal(report.collectedCents, 10000);
  });

  it('includes unbilled hard costs in engagement margin so margin is never overstated', () => {
    const ledger = seedPractice();
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 120, description: 'Prep' });
    addExpense(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-02', category: 'filing', amountCents: 7500, description: 'Court fee' });
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-03', dueDate: '2026-04-03' }, ctx);
    approveInvoice(ledger, inv.id, ctx);
    addExpense(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-04', category: 'courier', amountCents: 2500, description: 'Unbilled disbursement' });
    const report = computeFirmAnalytics(ledger, '2026-03-04');
    assert.equal(report.engagements[0]?.hardCostCents, 2500);
    assert.equal(report.engagements[0]?.staffCostCents, 16000);
    assert.equal(report.engagements[0]?.billedCents, 47500);
    assert.equal(report.engagements[0]?.billedMarginCents, 29000);
    assert.equal(report.clients[0]?.hardCostCents, 2500);
  });

  it('computes effective realization in basis points and a fail-safe effective hourly rate', () => {
    const empty = seedPractice();
    const zeroHours = computeFirmAnalytics(empty, '2026-03-01');
    assert.equal(zeroHours.effectiveHourlyRateCents, null);
    assert.equal(zeroHours.effectiveRealizationBps, 0);

    const ledger = seedPractice();
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 120, description: 'Prep' });
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-10', dueDate: '2026-04-10' }, ctx);
    approveInvoice(ledger, inv.id, ctx);
    recordPayment(ledger, { invoiceId: inv.id, date: '2026-03-11', amountCents: 20000, method: 'ach', reference: 'ACH' }, ctx);
    const report = computeFirmAnalytics(ledger, '2026-03-11');
    assert.equal(report.standardWipCents, 40000);
    assert.equal(report.collectedCents, 20000);
    assert.equal(report.effectiveRealizationBps, 5000);
    assert.equal(report.effectiveHourlyRateCents, 10000);
  });
});

describe('Spec E P0 IOLTA / trust accounting guardrails', () => {
  it('flags outstanding trust checks >90 days warning and >180 days stale/escheatment', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'alice', name: 'Alice' });
    recordTrustOutstandingCheck(ledger, {
      id: 'ck-fresh', clientId: 'alice', checkNumber: '1001', issueDate: '2026-06-15', amountCents: 1000,
    });
    recordTrustOutstandingCheck(ledger, {
      id: 'ck-warn', clientId: 'alice', checkNumber: '1002', issueDate: '2026-03-15', amountCents: 2000,
    });
    recordTrustOutstandingCheck(ledger, {
      id: 'ck-stale', clientId: 'alice', checkNumber: '1003', issueDate: '2025-12-01', amountCents: 3000,
    });
    recordTrustOutstandingCheck(ledger, {
      id: 'ck-cleared', clientId: 'alice', checkNumber: '1004', issueDate: '2025-11-01', amountCents: 4000,
    });
    clearTrustOutstandingCheck(ledger, 'ck-cleared', '2026-06-01');
    const flags = classifyStaleTrustChecks(ledger, '2026-06-30');
    assert.equal(flags.length, 2);
    assert.equal(flags.find((f) => f.id === 'ck-warn')?.severity, 'warning');
    assert.equal(flags.find((f) => f.id === 'ck-stale')?.severity, 'stale-escheatment');
    assert.equal(flags.some((f) => f.id === 'ck-fresh' || f.id === 'ck-cleared'), false);
    assert.throws(() => recordTrustOutstandingCheck(ledger, {
      id: 'ck-warn', clientId: 'alice', checkNumber: 'dup', issueDate: '2026-06-01', amountCents: 1,
    }), TimeBillingError);
    assert.throws(() => recordTrustOutstandingCheck(ledger, {
      id: 'ck-x', clientId: 'missing', checkNumber: '9', issueDate: '2026-06-01', amountCents: 1,
    }), TimeBillingError);
    assert.throws(() => clearTrustOutstandingCheck(ledger, 'missing', '2026-06-30'), TimeBillingError);
    assert.throws(() => clearTrustOutstandingCheck(ledger, 'ck-cleared', '2026-06-30'), TimeBillingError);
    assert.throws(() => clearTrustOutstandingCheck(ledger, 'ck-fresh', '2026-06-01'), TimeBillingError);
  });

  it('absorbs trust bank fees from the firm operating buffer and fails closed otherwise', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'alice', name: 'Alice' });
    recordTrustDeposit(ledger, { clientId: 'alice', date: '2026-03-01', amountCents: 100000, reference: 'A1', memo: 'Retainer' }, ctx);
    assert.throws(
      () => absorbTrustBankFee(ledger, { date: '2026-03-31', amountCents: 500, reference: 'FEE', memo: 'Service charge' }, ctx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'TRUST_INSUFFICIENT',
    );
    assert.equal(getClientTrustBalanceCents(ledger, 'alice'), 100000);
    depositFirmTrustBuffer(ledger, { date: '2026-03-02', amountCents: 1000, reference: 'BUF', memo: 'Firm buffer' }, ctx);
    const fee = absorbTrustBankFee(ledger, { date: '2026-03-31', amountCents: 500, reference: 'FEE', memo: 'Service charge' }, ctx);
    assert.equal(fee.type, 'bank-fee');
    assert.equal(getFirmTrustBufferCents(ledger), 500);
    assert.equal(getClientTrustBalanceCents(ledger, 'alice'), 100000);
    assert.throws(
      () => absorbTrustBankFee(ledger, { date: '2026-03-31', amountCents: 600, reference: 'FEE2', memo: 'Over buffer' }, ctx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'TRUST_INSUFFICIENT',
    );
    assert.throws(
      () => recordTrustDeposit(ledger, { clientId: 'firm-iolta-buffer', date: '2026-03-03', amountCents: 100, reference: 'X', memo: 'Nope' }, ctx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'TRUST_COMMINGLING',
    );
    (ledger.trustTransactions[0] as { deltaCents: number }).deltaCents = -1;
    assert.throws(
      () => absorbTrustBankFee(ledger, { date: '2026-03-31', amountCents: 100, reference: 'FEE3', memo: 'Neg principal' }, ctx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'TRUST_INSUFFICIENT',
    );
    const gl = generateGlJournalEntries(ledger);
    for (const je of gl) assert.equal(je.totalDebitsCents, je.totalCreditsCents);
  });

  it('scopes verifyTrustInvariants and 3-way recon as-of statementDate despite post-date activity', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'alice', name: 'Alice' });
    addClient(ledger, { id: 'bob', name: 'Bob' });
    recordTrustDeposit(ledger, { clientId: 'alice', date: '2026-03-01', amountCents: 100000, reference: 'A1', memo: 'Retainer' }, ctx);
    recordTrustDeposit(ledger, { clientId: 'bob', date: '2026-03-02', amountCents: 50000, reference: 'B1', memo: 'Retainer' }, ctx);
    recordTrustDisbursement(ledger, { clientId: 'alice', date: '2026-03-10', amountCents: 20000, type: 'disbursement', reference: 'CK-1', memo: 'Filing' }, ctx);
    recordTrustOutstandingCheck(ledger, {
      id: 'ck-1', clientId: 'alice', checkNumber: 'CK-1', issueDate: '2026-03-10', amountCents: 20000,
    });
    recordTrustBankStatement(ledger, {
      id: 'st-mar', statementDate: '2026-03-31', statementBalanceCents: 125000,
      depositsInTransitCents: 10000, outstandingChecksCents: 5000,
    });
    const march = computeThreeWayTrustReconciliation(ledger, 'st-mar');
    assert.equal(march.balanced, true);
    assert.equal(march.trustBookLedgerBalanceCents, 130000);

    recordTrustDeposit(ledger, { clientId: 'alice', date: '2026-04-05', amountCents: 25000, reference: 'A2', memo: 'April top-up' }, ctx);
    const last = ledger.trustTransactions[ledger.trustTransactions.length - 1] as { runningBalanceCents: number };
    last.runningBalanceCents = 1;
    assert.equal(verifyTrustInvariants(ledger).ok, false);
    assert.equal(verifyTrustInvariants(ledger, '2026-03-31').ok, true);
    const historical = computeThreeWayTrustReconciliation(ledger, 'st-mar');
    assert.equal(historical.balanced, true);
    assert.equal(historical.trustBookLedgerBalanceCents, 130000);
    assert.equal(historical.clientSubledgerSumCents, 130000);
    assert.equal(historical.invariantsOk, true);
  });
});

describe('Spec E P1 evergreen retainers and split billing', () => {
  it('computes evergreen floor breaches per engagement so a surplus cannot mask a deficit', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Acme' });
    addEngagement(ledger, { id: 'eA', clientId: 'c1', name: 'Matter A', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    addEngagement(ledger, { id: 'eB', clientId: 'c1', name: 'Matter B', type: 'audit', billingModel: 'hourly', taxYear: 2026 });
    recordTrustDeposit(ledger, {
      clientId: 'c1', date: '2026-01-02', amountCents: 40000, reference: 'DA', memo: 'A retainer', engagementId: 'eA',
    }, ctx);
    recordTrustDeposit(ledger, {
      clientId: 'c1', date: '2026-01-03', amountCents: 200000, reference: 'DB', memo: 'B retainer', engagementId: 'eB',
    }, ctx);
    assert.equal(getClientTrustBalanceCents(ledger, 'c1'), 240000);
    assert.equal(getEngagementTrustBalanceCents(ledger, 'eA'), 40000);
    addEvergreenRetainer(ledger, { id: 'egA', clientId: 'c1', engagementId: 'eA', floorCents: 100000, replenishToCents: 150000 });
    addEvergreenRetainer(ledger, { id: 'egB', clientId: 'c1', engagementId: 'eB', floorCents: 100000, replenishToCents: 150000 });
    const opened = scanEvergreenReplenishment(ledger, '2026-01-10');
    assert.equal(opened.length, 1);
    assert.equal(opened[0]?.engagementId, 'eA');
    assert.equal(opened[0]?.trustBalanceCents, 40000);
    assert.equal(opened[0]?.requestedCents, 110000);
    fulfillReplenishmentRequest(ledger, { requestId: opened[0]?.id ?? '', date: '2026-01-11', reference: 'RP-A' }, ctx);
    assert.equal(getEngagementTrustBalanceCents(ledger, 'eA'), 150000);
    assert.equal(getEngagementTrustBalanceCents(ledger, 'eB'), 200000);
    assert.throws(
      () => recordTrustDeposit(ledger, {
        clientId: 'c1', date: '2026-01-11', amountCents: 100, reference: 'X', memo: 'Bad eng', engagementId: 'missing',
      }, ctx),
      TimeBillingError,
    );
    addClient(ledger, { id: 'c2', name: 'Other' });
    addEngagement(ledger, { id: 'eZ', clientId: 'c2', name: 'Other matter', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    assert.throws(
      () => recordTrustDeposit(ledger, {
        clientId: 'c1', date: '2026-01-11', amountCents: 100, reference: 'Y', memo: 'Cross', engagementId: 'eZ',
      }, ctx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'TRUST_COMMINGLING',
    );
    assert.throws(
      () => recordTrustDisbursement(ledger, {
        clientId: 'c1', date: '2026-01-12', amountCents: 150001, type: 'disbursement', reference: 'CK', memo: 'Over A', engagementId: 'eA',
      }, ctx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'TRUST_INSUFFICIENT',
    );
  });

  it('allocates 33.33/33.33/33.34 split invoices with largest-remainder pennies and zero drift', () => {
    const shares = [
      { id: 'p1', percentBps: 3333 },
      { id: 'p2', percentBps: 3333 },
      { id: 'p3', percentBps: 3334 },
    ];
    const split = allocateInvoiceSplitCents(100, shares);
    assert.deepEqual(split.map((s) => s.amountCents), [33, 33, 34]);
    assert.equal(split.reduce((n, s) => n + s.amountCents, 0), 100);
    const penny = allocateInvoiceSplitCents(1, shares);
    assert.deepEqual(penny.map((s) => s.amountCents), [0, 0, 1]);
    const exact = allocateInvoiceSplitCents(10000, shares);
    assert.deepEqual(exact.map((s) => s.amountCents), [3333, 3333, 3334]);
    assert.throws(() => allocateInvoiceSplitCents(100, []), TimeBillingError);
    assert.throws(() => allocateInvoiceSplitCents(100, [{ id: 'p1', percentBps: 5000 }]), TimeBillingError);
    assert.throws(() => allocateInvoiceSplitCents(100, [
      { id: 'p1', percentBps: 5000 }, { id: 'p1', percentBps: 5000 },
    ]), TimeBillingError);
    assert.throws(() => allocateInvoiceSplitCents(-1, shares), TimeBillingError);
  });
});
