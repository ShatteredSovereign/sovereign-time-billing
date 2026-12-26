import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  TimeBillingError,
  addClient,
  addEngagement,
  addStaff,
  addTimeEntry,
  approveInvoice,
  computeFirmAnalytics,
  computeUnbilledWipAging,
  createEmptyLedger,
  createStandaloneContext,
  exportFirmAnalytics,
  exportThreeWayTrustReconciliation,
  generateEngagementInvoice,
  getTotalTrustLiabilityCents,
  recordPayment,
  recordTrustBankStatement,
  recordTrustDeposit,
  recordTrustDisbursement,
  assertThreeWayTrustBalanced,
  computeThreeWayTrustReconciliation,
} from '../src/index.ts';

const ctx = createStandaloneContext('Test Firm', 2026);

describe('firm analytics exports and IOLTA three-way trust reconciliation', () => {
  it('computes utilization, billing/collection realization, margins, and WIP aging buckets', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Acme' });
    addStaff(ledger, { id: 's1', name: 'Alex', title: 'Senior', standardRateCents: 20000, costRateCents: 8000, targetBillableMinutesPerMonth: 600 });
    addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-01-05', minutes: 120, description: 'Prep' });
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-02-10', minutes: 30, description: 'Follow-up' });
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-20', minutes: 60, description: 'Review' });
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-04-20', minutes: 15, description: 'Current' });
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-05-01', minutes: 15, description: 'Future' });
    const aging = computeUnbilledWipAging(ledger, '2026-04-25');
    assert.equal(aging.daysOver90Cents, 40000); // Jan 5 -> Apr 25 = 110 days
    assert.equal(aging.days61To90Cents, 10000); // Feb 10 -> Apr 25 = 74 days
    assert.equal(aging.days31To60Cents, 20000); // Mar 20 -> Apr 25 = 36 days
    assert.equal(aging.days0To30Cents, 5000); // Apr 20 -> Apr 25
    assert.equal(aging.totalCents, 75000); // May 1 future entry excluded
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-04-26', dueDate: '2026-05-26' }, ctx);
    approveInvoice(ledger, inv.id, ctx);
    recordPayment(ledger, { invoiceId: inv.id, date: '2026-04-27', amountCents: 30000, method: 'ach', reference: 'ACH' }, ctx);
    const report = computeFirmAnalytics(ledger, '2026-04-27');
    assert.equal(report.staff[0]?.utilizationBps, 4000); // 240/600
    assert.equal(report.billingRealizationBps, 9375); // 75000 / 80000
    assert.equal(report.billedCents, 75000);
    assert.equal(report.collectedCents, 30000);
    assert.equal(report.collectionRealizationBps, 4000);
    assert.equal(report.clients[0]?.staffCostCents, 32000);
    assert.equal(report.clients[0]?.collectedMarginCents, -2000);
    assert.equal(report.engagements[0]?.billedMarginCents, 43000);
    const json = exportFirmAnalytics(ledger, '2026-04-27', 'json');
    assert.ok(json.includes('"collectionRealizationBps": 4000'));
    const csv = exportFirmAnalytics(ledger, '2026-04-27', 'csv');
    assert.ok(csv.includes('wip-aging') && csv.includes('Alex'));
    const html = exportFirmAnalytics(ledger, '2026-04-27', 'html');
    assert.ok(html.includes('Firm Utilization') && html.includes('sov-emblem') && html.includes('Unbilled WIP Aging'));
  });

  it('reconciles adjusted bank, trust book, and client sub-ledgers to the cent and fails closed on variance', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'alice', name: 'Alice' });
    addClient(ledger, { id: 'bob', name: 'Bob' });
    recordTrustDeposit(ledger, { clientId: 'alice', date: '2026-03-01', amountCents: 100000, reference: 'A1', memo: 'Retainer' }, ctx);
    recordTrustDeposit(ledger, { clientId: 'bob', date: '2026-03-02', amountCents: 50000, reference: 'B1', memo: 'Retainer' }, ctx);
    recordTrustDisbursement(ledger, { clientId: 'alice', date: '2026-03-10', amountCents: 20000, type: 'disbursement', reference: 'CK-1', memo: 'Filing' }, ctx);
    assert.equal(getTotalTrustLiabilityCents(ledger), 130000);
    recordTrustBankStatement(ledger, {
      id: 'st-mar', statementDate: '2026-03-31', statementBalanceCents: 125000,
      depositsInTransitCents: 10000, outstandingChecksCents: 5000,
    });
    const ok = assertThreeWayTrustBalanced(ledger, 'st-mar');
    assert.equal(ok.adjustedBankBalanceCents, 130000);
    assert.equal(ok.trustBookLedgerBalanceCents, 130000);
    assert.equal(ok.clientSubledgerSumCents, 130000);
    assert.equal(ok.balanced, true);
    const csv = exportThreeWayTrustReconciliation(ledger, 'st-mar', 'csv');
    assert.ok(csv.includes('adjusted-bank') && csv.includes('Alice'));
    const html = exportThreeWayTrustReconciliation(ledger, 'st-mar', 'html');
    assert.ok(html.includes('IN BALANCE') && html.includes('sov-emblem'));
    const json = exportThreeWayTrustReconciliation(ledger, 'st-mar', 'json');
    assert.ok(json.includes('"balanced": true'));

    recordTrustBankStatement(ledger, {
      id: 'st-bad', statementDate: '2026-03-31', statementBalanceCents: 125000,
      depositsInTransitCents: 0, outstandingChecksCents: 0,
    });
    const bad = computeThreeWayTrustReconciliation(ledger, 'st-bad');
    assert.equal(bad.balanced, false);
    assert.equal(bad.bankVsBookVarianceCents, -5000);
    assert.throws(
      () => assertThreeWayTrustBalanced(ledger, 'st-bad'),
      (e: unknown) => e instanceof TimeBillingError && e.code === 'TRUST_OUT_OF_BALANCE',
    );
    assert.throws(() => computeThreeWayTrustReconciliation(ledger, 'missing'), TimeBillingError);
    assert.throws(() => recordTrustBankStatement(ledger, {
      id: 'st-mar', statementDate: '2026-03-31', statementBalanceCents: 1, depositsInTransitCents: 0, outstandingChecksCents: 0,
    }), TimeBillingError);
  });
});
