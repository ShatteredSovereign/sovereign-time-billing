import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TimeBillingError,
  addCalendarMonths,
  addClient,
  addEngagement,
  addEvergreenRetainer,
  addMilestone,
  addRecurringFee,
  addStaff,
  addTimeEntry,
  approveInvoice,
  billDueRecurringFees,
  computeProgressBillingStatus,
  createEmptyLedger,
  createStandaloneContext,
  fulfillReplenishmentRequest,
  generateEngagementInvoice,
  generateGlJournalEntries,
  getClientTrustBalanceCents,
  invoiceReplenishmentRequest,
  recordPayment,
  recordTrustDeposit,
  recordTrustDisbursement,
  scanEvergreenReplenishment,
  setProgressBudget,
  setRecurringFeeStatus,
} from '../src/index.ts';

const ctx = createStandaloneContext('Test Firm', 2026);

function seed(): ReturnType<typeof createEmptyLedger> {
  const ledger = createEmptyLedger();
  addClient(ledger, { id: 'c1', name: 'Acme' });
  addStaff(ledger, { id: 's1', name: 'Pat', title: 'Partner', standardRateCents: 25000, costRateCents: 9000 });
  addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Monthly books', type: 'bookkeeping', billingModel: 'fixed-fee', fixedFeeCents: 120000, taxYear: 2026 });
  addEngagement(ledger, { id: 'e2', clientId: 'c1', name: 'Audit progress', type: 'audit', billingModel: 'progress', fixedFeeCents: 80000, taxYear: 2026 });
  return ledger;
}

describe('recurring retainers, evergreen replenishment, and progress billing', () => {
  it('advances month-end cadence dates and bills monthly plus quarterly schedules in integer cents', () => {
    assert.equal(addCalendarMonths('2026-01-31', 1), '2026-02-28');
    assert.equal(addCalendarMonths('2024-01-31', 1), '2024-02-29');
    const ledger = seed();
    addRecurringFee(ledger, { id: 'r1', clientId: 'c1', engagementId: 'e1', kind: 'retainer', cadence: 'monthly', amountCents: 150000, startDate: '2026-01-15' });
    addRecurringFee(ledger, { id: 'sub1', clientId: 'c1', engagementId: 'e1', kind: 'subscription', cadence: 'quarterly', amountCents: 90000, startDate: '2026-01-15' });
    const billed = billDueRecurringFees(ledger, '2026-03-15', '2026-03-30', ctx);
    assert.equal(billed.length, 4);
    assert.equal(billed[0]?.lines[0]?.amountCents, 150000);
    assert.equal(billed[0]?.lines[0]?.kind, 'retainer');
    assert.equal(ledger.recurringFees[0]?.nextBillDate, '2026-04-15');
    assert.equal(ledger.recurringFees[1]?.nextBillDate, '2026-04-15');
    for (const inv of billed) approveInvoice(ledger, inv.id, ctx);
    const gl = generateGlJournalEntries(ledger);
    for (const je of gl) assert.equal(je.totalDebitsCents, je.totalCreditsCents);
    assert.equal(billDueRecurringFees(ledger, '2026-03-15', '2026-03-30', ctx).length, 0);
  });

  it('pauses schedules, rejects duplicates and cross-client engagements, and blocks cancelled mutation', () => {
    const ledger = seed();
    addClient(ledger, { id: 'c2', name: 'Other' });
    addEngagement(ledger, { id: 'e9', clientId: 'c2', name: 'Other tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    addRecurringFee(ledger, { id: 'r1', clientId: 'c1', engagementId: 'e1', kind: 'retainer', cadence: 'monthly', amountCents: 10000, startDate: '2026-02-01' });
    assert.throws(() => addRecurringFee(ledger, { id: 'r1', clientId: 'c1', engagementId: 'e1', kind: 'retainer', cadence: 'monthly', amountCents: 10000, startDate: '2026-02-01' }), TimeBillingError);
    assert.throws(() => addRecurringFee(ledger, { id: 'r2', clientId: 'c1', engagementId: 'e9', kind: 'retainer', cadence: 'monthly', amountCents: 10000, startDate: '2026-02-01' }), TimeBillingError);
    setRecurringFeeStatus(ledger, 'r1', 'paused');
    assert.equal(billDueRecurringFees(ledger, '2026-02-01', '2026-02-15', ctx).length, 0);
    setRecurringFeeStatus(ledger, 'r1', 'cancelled');
    assert.throws(() => setRecurringFeeStatus(ledger, 'r1', 'active'), TimeBillingError);
    assert.throws(() => setRecurringFeeStatus(ledger, 'missing', 'paused'), TimeBillingError);
    assert.throws(() => addCalendarMonths('2026-01-01', 0), TimeBillingError);
    addRecurringFee(ledger, { id: 'r-due', clientId: 'c1', engagementId: 'e1', kind: 'subscription', cadence: 'monthly', amountCents: 5000, startDate: '2026-03-01' });
    assert.throws(() => billDueRecurringFees(ledger, '2026-03-01', '2026-02-01', ctx), TimeBillingError);
  });

  it('opens evergreen replenishment when trust drops below floor and fulfills via IOLTA deposit', () => {
    const ledger = seed();
    recordTrustDeposit(ledger, { clientId: 'c1', date: '2026-01-02', amountCents: 200000, reference: 'DEP', memo: 'Retainer' }, ctx);
    addEvergreenRetainer(ledger, { id: 'eg1', clientId: 'c1', engagementId: 'e1', floorCents: 100000, replenishToCents: 250000 });
    assert.equal(scanEvergreenReplenishment(ledger, '2026-01-10').length, 0);
    recordTrustDisbursement(ledger, { clientId: 'c1', date: '2026-01-20', amountCents: 150000, type: 'disbursement', reference: 'CK', memo: 'Earned fees paid out' }, ctx);
    assert.equal(getClientTrustBalanceCents(ledger, 'c1'), 50000);
    const opened = scanEvergreenReplenishment(ledger, '2026-01-21');
    assert.equal(opened.length, 1);
    assert.equal(opened[0]?.requestedCents, 200000);
    assert.equal(scanEvergreenReplenishment(ledger, '2026-01-22').length, 0);
    const requestId = opened[0]?.id ?? '';
    const notice = invoiceReplenishmentRequest(ledger, { requestId, date: '2026-01-22', dueDate: '2026-02-05' }, ctx);
    assert.equal(notice.purpose, 'trust-replenishment');
    approveInvoice(ledger, notice.id, ctx);
    assert.throws(
      () => recordPayment(ledger, { invoiceId: notice.id, date: '2026-01-23', amountCents: 200000, method: 'ach', reference: 'NOPE' }, ctx),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'STATE_CONFLICT',
    );
    assert.equal(generateGlJournalEntries(ledger).filter((j) => j.sourceId === notice.id).length, 0);
    fulfillReplenishmentRequest(ledger, { requestId, date: '2026-01-24', reference: 'WIRE-RP' }, ctx);
    assert.equal(getClientTrustBalanceCents(ledger, 'c1'), 250000);
    assert.equal(ledger.replenishmentRequests[0]?.status, 'fulfilled');
    assert.throws(() => invoiceReplenishmentRequest(ledger, { requestId, date: '2026-01-25' }, ctx), TimeBillingError);
    assert.throws(() => fulfillReplenishmentRequest(ledger, { requestId, date: '2026-01-25' }, ctx), TimeBillingError);
    assert.throws(() => addEvergreenRetainer(ledger, { id: 'eg1', clientId: 'c1', engagementId: 'e1', floorCents: 1, replenishToCents: 2 }), TimeBillingError);
    assert.throws(() => addEvergreenRetainer(ledger, { id: 'eg2', clientId: 'c1', engagementId: 'e1', floorCents: 100, replenishToCents: 100 }), TimeBillingError);
    assert.throws(() => addEvergreenRetainer(ledger, { id: 'eg3', clientId: 'c1', engagementId: 'missing', floorCents: 1, replenishToCents: 2 }), TimeBillingError);
    assert.throws(() => invoiceReplenishmentRequest(ledger, { requestId: 'missing', date: '2026-01-25' }, ctx), TimeBillingError);
    recordTrustDisbursement(ledger, { clientId: 'c1', date: '2026-01-26', amountCents: 200000, type: 'disbursement', reference: 'CK2', memo: 'Drain' }, ctx);
    const again = scanEvergreenReplenishment(ledger, '2026-01-27');
    assert.equal(again.length, 1);
    fulfillReplenishmentRequest(ledger, { requestId: again[0]?.id ?? '', date: '2026-01-28' }, ctx);
    assert.equal(getClientTrustBalanceCents(ledger, 'c1'), 250000);
  });

  it('tracks progress budget-vs-actual realization in integer cents', () => {
    const ledger = seed();
    addMilestone(ledger, { id: 'm1', engagementId: 'e2', title: 'Planning', amountCents: 30000, dueDate: '2026-02-01' });
    addMilestone(ledger, { id: 'm2', engagementId: 'e2', title: 'Fieldwork', amountCents: 50000, dueDate: '2026-04-01' });
    setProgressBudget(ledger, { engagementId: 'e2', budgetCents: 80000, budgetMinutes: 600 });
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e2', date: '2026-02-02', minutes: 120, description: 'Planning' });
    const before = computeProgressBillingStatus(ledger, 'e2');
    assert.equal(before.unbilledMilestoneCents, 80000);
    assert.equal(before.actualTimeCents, 50000);
    assert.equal(before.actualCostCents, 18000);
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e2', issueDate: '2026-02-10', dueDate: '2026-03-10' }, ctx);
    approveInvoice(ledger, inv.id, ctx);
    const after = computeProgressBillingStatus(ledger, 'e2');
    assert.equal(after.billedMilestoneCents, 30000);
    assert.equal(after.remainingBudgetCents, 50000);
    assert.equal(after.billedRealizationBps, 3750);
    setProgressBudget(ledger, { engagementId: 'e2', budgetCents: 90000, budgetMinutes: 0 });
    assert.equal(computeProgressBillingStatus(ledger, 'e2').budgetCents, 90000);
    assert.throws(() => computeProgressBillingStatus(ledger, 'missing'), TimeBillingError);
    assert.throws(() => setProgressBudget(ledger, { engagementId: 'missing', budgetCents: 1, budgetMinutes: 0 }), TimeBillingError);
  });
});
