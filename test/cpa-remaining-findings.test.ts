import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addClient,
  addEngagement,
  addEvergreenRetainer,
  addMilestone,
  addStaff,
  addTimeEntry,
  approveInvoice,
  computeFirmAnalytics,
  createEmptyLedger,
  createStandaloneContext,
  exportFirmAnalytics,
  fulfillReplenishmentRequest,
  generateEngagementInvoice,
  generateGlJournalEntries,
  getClientTrustBalanceCents,
  getEngagementTrustBalanceCents,
  invoiceReplenishmentRequest,
  issueCreditMemo,
  recordPayment,
  recordTrustDeposit,
  scanEvergreenReplenishment,
} from '../src/index.ts';

const ctx = createStandaloneContext('Test Firm', 2026);

function seedHourly(): ReturnType<typeof createEmptyLedger> {
  const ledger = createEmptyLedger();
  addClient(ledger, { id: 'c1', name: 'Acme' });
  addStaff(ledger, { id: 's1', name: 'Alex', title: 'Senior', standardRateCents: 20000, costRateCents: 8000, targetBillableMinutesPerMonth: 600 });
  addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
  return ledger;
}

describe('remaining CPA audit findings', () => {
  it('deducts issued credits from billing realization so a 10% credit reports 9000 bps', () => {
    const ledger = seedHourly();
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 120, description: 'Prep' });
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-10', dueDate: '2026-04-10' }, ctx);
    approveInvoice(ledger, inv.id, ctx);
    const before = computeFirmAnalytics(ledger, '2026-03-10');
    assert.equal(before.standardWipCents, 40000);
    assert.equal(before.billedCents, 40000);
    assert.equal(before.billingRealizationBps, 10000);
    issueCreditMemo(ledger, { invoiceId: inv.id, date: '2026-03-11', amountCents: 4000, reason: 'Courtesy 10%' }, ctx);
    const after = computeFirmAnalytics(ledger, '2026-03-11');
    assert.equal(after.billedCents, 36000);
    assert.equal(after.billingRealizationBps, 9000);
  });

  it('does not let untagged trust deposits mask an engagement evergreen floor', () => {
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
    recordTrustDeposit(ledger, {
      clientId: 'c1', date: '2026-01-04', amountCents: 200000, reference: 'U1', memo: 'Untagged client deposit',
    }, ctx);
    assert.equal(getClientTrustBalanceCents(ledger, 'c1'), 440000);
    assert.equal(getEngagementTrustBalanceCents(ledger, 'eA'), 40000);
    addEvergreenRetainer(ledger, { id: 'egA', clientId: 'c1', engagementId: 'eA', floorCents: 100000, replenishToCents: 150000 });
    addEvergreenRetainer(ledger, { id: 'egB', clientId: 'c1', engagementId: 'eB', floorCents: 100000, replenishToCents: 150000 });
    const opened = scanEvergreenReplenishment(ledger, '2026-01-10');
    assert.equal(opened.length, 1);
    assert.equal(opened[0]?.engagementId, 'eA');
    assert.equal(opened[0]?.trustBalanceCents, 40000);
    assert.equal(opened[0]?.requestedCents, 110000);

    const untaggedOnly = createEmptyLedger();
    addClient(untaggedOnly, { id: 'c1', name: 'Acme' });
    addEngagement(untaggedOnly, { id: 'eA', clientId: 'c1', name: 'Matter A', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    addEngagement(untaggedOnly, { id: 'eB', clientId: 'c1', name: 'Matter B', type: 'audit', billingModel: 'hourly', taxYear: 2026 });
    recordTrustDeposit(untaggedOnly, {
      clientId: 'c1', date: '2026-01-03', amountCents: 200000, reference: 'DB', memo: 'B retainer', engagementId: 'eB',
    }, ctx);
    recordTrustDeposit(untaggedOnly, {
      clientId: 'c1', date: '2026-01-04', amountCents: 200000, reference: 'U1', memo: 'Untagged client deposit',
    }, ctx);
    addEvergreenRetainer(untaggedOnly, { id: 'egA', clientId: 'c1', engagementId: 'eA', floorCents: 100000, replenishToCents: 150000 });
    const masked = scanEvergreenReplenishment(untaggedOnly, '2026-01-10');
    assert.equal(masked.length, 1);
    assert.equal(masked[0]?.engagementId, 'eA');
    assert.equal(masked[0]?.trustBalanceCents, 0);
    fulfillReplenishmentRequest(untaggedOnly, { requestId: masked[0]?.id ?? '', date: '2026-01-11', reference: 'RP-A' }, ctx);
    assert.equal(getEngagementTrustBalanceCents(untaggedOnly, 'eA'), 150000);
    assert.equal(getEngagementTrustBalanceCents(untaggedOnly, 'eB'), 200000);
  });

  it('records a payment when a replenishment invoice is marked paid', () => {
    const ledger = seedHourly();
    recordTrustDeposit(ledger, { clientId: 'c1', date: '2026-01-02', amountCents: 50000, reference: 'DEP', memo: 'Retainer' }, ctx);
    addEvergreenRetainer(ledger, { id: 'eg1', clientId: 'c1', engagementId: 'e1', floorCents: 100000, replenishToCents: 250000 });
    const opened = scanEvergreenReplenishment(ledger, '2026-01-21');
    assert.equal(opened.length, 1);
    const requestId = opened[0]?.id ?? '';
    const notice = invoiceReplenishmentRequest(ledger, { requestId, date: '2026-01-22', dueDate: '2026-02-05' }, ctx);
    approveInvoice(ledger, notice.id, ctx);
    assert.equal(ledger.payments.length, 0);
    fulfillReplenishmentRequest(ledger, { requestId, date: '2026-01-24', reference: 'WIRE-RP' }, ctx);
    const paid = ledger.invoices.find((i) => i.id === notice.id);
    assert.equal(paid?.status, 'paid');
    assert.equal(paid?.paidCents, notice.balanceCents);
    assert.equal(paid?.balanceCents, 0);
    assert.equal(ledger.payments.length, 1);
    assert.equal(ledger.payments[0]?.invoiceId, notice.id);
    assert.equal(ledger.payments[0]?.amountCents, notice.subtotalCents);
    assert.equal(ledger.payments[0]?.date, '2026-01-24');
    assert.equal(ledger.payments[0]?.reference, 'WIRE-RP');
    const gl = generateGlJournalEntries(ledger);
    for (const je of gl) assert.equal(je.totalDebitsCents, je.totalCreditsCents);
    assert.equal(gl.filter((j) => j.sourceType === 'payment').length, 0);
    assert.equal(getClientTrustBalanceCents(ledger, 'c1'), 250000);
  });

  it('returns null effective hourly rate when worked hours are zero', () => {
    const empty = seedHourly();
    const zeroHours = computeFirmAnalytics(empty, '2026-03-01');
    assert.equal(zeroHours.effectiveHourlyRateCents, null);
    const html = exportFirmAnalytics(empty, '2026-03-01', 'html');
    assert.ok(html.includes('Effective hourly rate n/a'));
    const json = exportFirmAnalytics(empty, '2026-03-01', 'json');
    assert.ok(json.includes('"effectiveHourlyRateCents": null'));

    const ledger = seedHourly();
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 120, description: 'Prep' });
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-10', dueDate: '2026-04-10' }, ctx);
    approveInvoice(ledger, inv.id, ctx);
    const unpaid = computeFirmAnalytics(ledger, '2026-03-10');
    assert.equal(unpaid.effectiveHourlyRateCents, 0);
  });

  it('Spec E S7-04 bills fixed-fee milestones without double-billing measured time', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Acme' });
    addStaff(ledger, { id: 's1', name: 'Alex', title: 'Senior', standardRateCents: 20000, costRateCents: 8000, targetBillableMinutesPerMonth: 600 });
    addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Fixed fee return', type: 'tax', billingModel: 'fixed-fee', fixedFeeCents: 12000, taxYear: 2026 });
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 57, description: 'Prep' });
    addMilestone(ledger, { id: 'm1', engagementId: 'e1', title: 'Delivery', amountCents: 12000, dueDate: '2026-03-10' });
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-10', dueDate: '2026-04-10' }, ctx);
    assert.equal(inv.subtotalCents, 12000);
    assert.equal(inv.lines.some((line) => line.kind === 'time'), false);
    assert.equal(inv.lines.some((line) => line.kind === 'milestone'), true);
    assert.equal(ledger.timeEntries[0]?.amountCents, 19000);
    assert.equal(ledger.timeEntries[0]?.invoiceId, inv.id);
    approveInvoice(ledger, inv.id, ctx);
    recordPayment(ledger, { invoiceId: inv.id, date: '2026-03-11', amountCents: 12000, method: 'ach', reference: 'ACH' }, ctx);
    const report = computeFirmAnalytics(ledger, '2026-03-11');
    assert.equal(report.standardWipCents, 19000);
    assert.equal(report.billedCents, 12000);
    assert.equal(report.collectedCents, 12000);
    assert.equal(report.billingRealizationBps, 6316);
    assert.equal(report.effectiveRealizationBps, 6316);

    const hourly = seedHourly();
    addTimeEntry(hourly, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 57, description: 'Prep' });
    const hourlyInv = generateEngagementInvoice(hourly, { engagementId: 'e1', issueDate: '2026-03-10', dueDate: '2026-04-10' }, ctx);
    assert.equal(hourlyInv.subtotalCents, 19000);
    assert.equal(hourlyInv.lines[0]?.kind, 'time');
  });

  it('opens evergreen replenishment when every client trust deposit is untagged', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Acme' });
    addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Matter A', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    recordTrustDeposit(ledger, {
      clientId: 'c1', date: '2026-01-02', amountCents: 40000, reference: 'U1', memo: 'Untagged retainer',
    }, ctx);
    recordTrustDeposit(ledger, {
      clientId: 'c1', date: '2026-01-03', amountCents: 20000, reference: 'U2', memo: 'Untagged top-up',
    }, ctx);
    assert.equal(getClientTrustBalanceCents(ledger, 'c1'), 60000);
    addEvergreenRetainer(ledger, { id: 'eg1', clientId: 'c1', engagementId: 'e1', floorCents: 100000, replenishToCents: 150000 });
    const opened = scanEvergreenReplenishment(ledger, '2026-01-10');
    assert.equal(opened.length, 1);
    assert.equal(opened[0]?.engagementId, 'e1');
    assert.equal(opened[0]?.trustBalanceCents, 60000);
    assert.equal(opened[0]?.floorCents, 100000);
    assert.equal(opened[0]?.requestedCents, 90000);

    const aboveFloor = createEmptyLedger();
    addClient(aboveFloor, { id: 'c1', name: 'Acme' });
    addEngagement(aboveFloor, { id: 'e1', clientId: 'c1', name: 'Matter A', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    recordTrustDeposit(aboveFloor, {
      clientId: 'c1', date: '2026-01-02', amountCents: 200000, reference: 'U3', memo: 'Untagged surplus',
    }, ctx);
    (aboveFloor.trustTransactions[0] as { engagementId?: string | null }).engagementId = null;
    addEvergreenRetainer(aboveFloor, { id: 'eg1', clientId: 'c1', engagementId: 'e1', floorCents: 100000, replenishToCents: 150000 });
    assert.equal(scanEvergreenReplenishment(aboveFloor, '2026-01-10').length, 0);
  });
});
