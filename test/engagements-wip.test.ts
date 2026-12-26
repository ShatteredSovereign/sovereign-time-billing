import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TimeBillingError,
  addClient,
  addEngagement,
  addExpense,
  addMilestone,
  addStaff,
  addTimeEntry,
  approveInvoice,
  computeClientProfitability,
  computeStaffMetrics,
  createEmptyLedger,
  decideWipAdjustment,
  generateEngagementInvoice,
  getEngagementWip,
  proposeWipAdjustment,
  resolveBillingRateCents,
  setRateOverride,
  startTimer,
  stopTimer,
  transitionTimeReviewState,
} from '../src/index.ts';

const preparerCtx = { activeSeatRole: 'preparer' as const, activeSeatId: 'seat-prep' };
const partnerCtx = { activeSeatRole: 'partner' as const, activeSeatId: 'seat-partner' };

describe('engagements, rate override hierarchy, timers, and WIP realization', () => {
  it('resolves rates in order: engagement override > client override > staff standard rate', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Delta Seafood LLC' });
    addStaff(ledger, { id: 's1', name: 'Morgan CPA', title: 'Manager', standardRateCents: 25000, costRateCents: 9000 });
    addEngagement(ledger, { id: 'e1', clientId: 'c1', name: '2026 Audit', type: 'audit', billingModel: 'hourly', taxYear: 2026 });

    assert.equal(resolveBillingRateCents(ledger, 's1', 'e1', '2026-01-15'), 25000);
    setRateOverride(ledger, { id: 'ro1', staffId: 's1', clientId: 'c1', rateCentsPerHour: 22000, effectiveDate: '2026-02-01' });
    assert.equal(resolveBillingRateCents(ledger, 's1', 'e1', '2026-01-15'), 25000);
    assert.equal(resolveBillingRateCents(ledger, 's1', 'e1', '2026-02-15'), 22000);

    setRateOverride(ledger, { id: 'ro2', staffId: 's1', engagementId: 'e1', rateCentsPerHour: 28000, effectiveDate: '2026-03-01' });
    assert.equal(resolveBillingRateCents(ledger, 's1', 'e1', '2026-03-05'), 28000);

    // Duplicate & invalid checks
    assert.throws(() => addClient(ledger, { id: 'c1', name: 'Dup' }), TimeBillingError);
    assert.throws(() => addStaff(ledger, { id: 's1', name: 'Dup', title: 'X', standardRateCents: 100, costRateCents: 50 }), TimeBillingError);
    assert.throws(() => addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Dup', type: 'tax', billingModel: 'hourly', taxYear: 2026 }), TimeBillingError);
    assert.throws(() => setRateOverride(ledger, { id: 'ro3', staffId: 's1', rateCentsPerHour: 100, effectiveDate: '2026-01-01' }), TimeBillingError);
  });

  it('tracks live timers, expenses, milestones, WIP write-downs with SoD, utilization, realization, and profitability', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Bayou Logistics' });
    addStaff(ledger, { id: 's1', name: 'Jordan CPA', title: 'Senior', standardRateCents: 20000, costRateCents: 8000, targetBillableMinutesPerMonth: 600 });
    addEngagement(ledger, { id: 'e1', clientId: 'c1', name: '2026 Tax & Advisory', type: 'tax', billingModel: 'progress', fixedFeeCents: 50000, taxYear: 2026 });
    addMilestone(ledger, { id: 'm1', engagementId: 'e1', title: 'Draft Return', amountCents: 25000, dueDate: '2026-03-10' });

    // Start & stop timer (plus double-timer rejection)
    startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Return prep', startedAt: '2026-03-01T10:00:00.000Z' });
    assert.throws(() => startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Dup' }), TimeBillingError);
    assert.throws(() => stopTimer(ledger, 's1', '2026-03-01T09:00:00.000Z'), TimeBillingError);
    const timerEntry = stopTimer(ledger, 's1', '2026-03-01T11:30:00.000Z');
    assert.equal(timerEntry.minutes, 90);
    assert.equal(timerEntry.reviewState, 'confirmed');
    transitionTimeReviewState(ledger, timerEntry.id, 'approved', partnerCtx);
    assert.equal(timerEntry.amountCents, 30000); // 1.5h * $200

    // Non-billable time + billable & non-billable expenses
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-02', minutes: 60, billable: false, description: 'Internal admin' });
    addExpense(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-02', category: 'filing-fee', amountCents: 5000, billable: true, description: 'State fee' });
    addExpense(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-02', category: 'postage', amountCents: 1000, billable: false, description: 'Internal postage' });

    // WIP write-down proposed by preparer, approved by partner (SoD verified)
    const adj = proposeWipAdjustment(ledger, { engagementId: 'e1', date: '2026-03-05', deltaCents: -5000, reason: 'client-goodwill', memo: 'First-year courtesy' }, preparerCtx);
    assert.throws(() => decideWipAdjustment(ledger, adj.id, 'approved', preparerCtx), TimeBillingError);
    decideWipAdjustment(ledger, adj.id, 'approved', partnerCtx);
    assert.throws(() => decideWipAdjustment(ledger, adj.id, 'rejected', partnerCtx), TimeBillingError);

    const wip = getEngagementWip(ledger, 'e1');
    assert.equal(wip.unbilledTimeCents, 30000);
    assert.equal(wip.unbilledExpenseCents, 5000);
    assert.equal(wip.approvedAdjustmentCents, -5000);
    assert.equal(wip.netUnbilledWipCents, 30000);

    // Invoice & approve
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-15', dueDate: '2026-04-14' }, preparerCtx);
    assert.equal(inv.subtotalCents, 55000); // 30000 time + 5000 exp + 25000 milestone - 5000 adj
    approveInvoice(ledger, inv.id, partnerCtx);

    const staffMetrics = computeStaffMetrics(ledger);
    assert.equal(staffMetrics[0]?.utilizationBps, 1500); // 90 / 600 = 15.00%
    assert.equal(staffMetrics[0]?.realizationBps, 10000); // 30000 / 30000 = 100.00%

    const prof = computeClientProfitability(ledger);
    assert.equal(prof[0]?.billedRevenueCents, 55000);
    assert.equal(prof[0]?.staffCostCents, 20000); // 2.5h total * $80 cost
    assert.equal(prof[0]?.expenseCostCents, 1000);
    assert.equal(prof[0]?.grossMarginCents, 34000);
  });
});
