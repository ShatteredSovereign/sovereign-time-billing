import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  OVERHEAD_ENGAGEMENT_ID,
  TimeBillingError,
  addClient,
  addEngagement,
  addStaff,
  addTimeEntry,
  computePaidTimeReconciliation,
  createEmptyLedger,
  createStandaloneContext,
  generateEngagementInvoice,
  resolveRunawayEntry,
  startPassiveSession,
  startTimer,
  stopPassiveSession,
  stopTimer,
  transitionTimeReviewState,
  updateSettings,
} from '../src/index.ts';

const ownerCtx = createStandaloneContext('Tolbert CPAs', 2026);

function setupBasicLedger() {
  const ledger = createEmptyLedger();
  addClient(ledger, { id: 'c1', name: 'Acme Corp' });
  addClient(ledger, { id: 'c2', name: 'Bayou Builders' });
  addStaff(ledger, { id: 's1', name: 'Alex CPA', title: 'Senior', standardRateCents: 20000, costRateCents: 8000 });
  addEngagement(ledger, { id: 'e1', clientId: 'c1', name: '2026 Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
  addEngagement(ledger, { id: 'e2', clientId: 'c2', name: '2026 Audit', type: 'audit', billingModel: 'hourly', taxYear: 2026 });
  return ledger;
}

describe('hybrid timeline core & 4 v0.1.0 defect fixes', () => {
  it('Defect #1: caps 24h forgotten runaway timer, flags overnight_cap_hit, blocks invoice, and resolves via keep/trim/reassign/discard', () => {
    const ledger = setupBasicLedger();
    startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Forgot to stop', startedAt: '2026-03-01T14:00:00.000Z' });
    const entry = stopTimer(ledger, 's1', '2026-03-02T14:00:00.000Z'); // 24h later!
    assert.equal(entry.rawSeconds, 28_800); // capped at 8h default, NOT 86,400s / 1,440m!
    assert.equal(entry.minutes, 480);
    assert.equal(entry.reviewState, 'suggested');
    assert.equal(entry.needsReview, true);
    assert.equal(entry.reviewFlagReason, 'runaway_timer_capped');
    assert.ok(entry.integrityFlags.includes('overnight_cap_hit'));

    // Cannot approve while needsReview is true, and cannot invoice
    assert.throws(() => transitionTimeReviewState(ledger, entry.id, 'approved', ownerCtx), TimeBillingError);
    assert.throws(() => generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-10', dueDate: '2026-04-10' }, ownerCtx), TimeBillingError);

    // Trim to actual 90 minutes -> clears needsReview -> can approve -> invoices cleanly
    const trimmed = resolveRunawayEntry(ledger, { entryId: entry.id, action: 'trim', trimMinutes: 90, reason: 'Actually worked 1.5h before leaving' });
    assert.equal(trimmed.minutes, 90);
    assert.equal(trimmed.rawSeconds, 5400);
    assert.equal(trimmed.needsReview, false);
    assert.equal(trimmed.reviewState, 'confirmed');
    assert.ok(trimmed.integrityFlags.includes('overnight_cap_hit')); // integrity flag persists!
    transitionTimeReviewState(ledger, trimmed.id, 'approved', ownerCtx);
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-10', dueDate: '2026-04-10' }, ownerCtx);
    assert.equal(inv.subtotalCents, 30000);

    // Also verify keep, reassign, discard actions
    startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Runaway 2', startedAt: '2026-03-03T14:00:00.000Z' });
    const e2 = stopTimer(ledger, 's1', '2026-03-04T14:00:00.000Z');
    const kept = resolveRunawayEntry(ledger, { entryId: e2.id, action: 'keep', reason: 'Full 8h crunch confirmed' });
    assert.equal(kept.reviewState, 'confirmed');

    startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Runaway 3', startedAt: '2026-03-05T14:00:00.000Z' });
    const e3 = stopTimer(ledger, 's1', '2026-03-06T14:00:00.000Z');
    const reassigned = resolveRunawayEntry(ledger, { entryId: e3.id, action: 'reassign', targetEngagementId: 'e2', reason: 'Wrong client' });
    assert.equal(reassigned.engagementId, 'e2');

    startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Runaway 4', startedAt: '2026-03-07T14:00:00.000Z' });
    const e4 = stopTimer(ledger, 's1', '2026-03-08T14:00:00.000Z');
    const discarded = resolveRunawayEntry(ledger, { entryId: e4.id, action: 'discard', reason: 'Accidental start' });
    assert.equal(discarded.reviewState, 'dismissed');
    assert.equal(discarded.amountCents, 0);
  });

  it('Defect #2: 5-second micro-timer preserves exact rawSeconds=5 with 0 billed minutes (never rounded to 1m)', () => {
    const ledger = setupBasicLedger();
    startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Accidental click', startedAt: '2026-03-01T15:00:00.000Z' });
    const micro = stopTimer(ledger, 's1', '2026-03-01T15:00:05.000Z');
    assert.equal(micro.rawSeconds, 5);
    assert.equal(micro.minutes, 0);
    assert.equal(micro.billedMinutes, 0);
    assert.equal(micro.amountCents, 0);
    assert.equal(micro.reviewState, 'suggested');
    assert.equal(micro.needsReview, true);
    assert.ok(micro.integrityFlags.includes('sub_threshold_noise'));
  });

  it('Defect #3: 11:30 PM America/Chicago stop dates to local Central day (never UTC next-day drift) and handles DST', () => {
    const ledger = setupBasicLedger();
    // 2026-03-01 22:30 to 23:30 CST (UTC-6) = 2026-03-02T04:30Z to 05:30Z
    startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Late night tax prep', startedAt: '2026-03-02T04:30:00.000Z', timeZone: 'America/Chicago' });
    const late = stopTimer(ledger, 's1', '2026-03-02T05:30:00.000Z');
    assert.equal(late.localDate, '2026-03-01');
    assert.equal(late.date, '2026-03-01');
    assert.equal(late.rawSeconds, 3600);

    // DST spring-forward in America/Chicago (2026-03-08 02:00 jumps to 03:00): 1 real UTC hour = 3600s
    startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'DST crossing', startedAt: '2026-03-08T07:30:00.000Z', timeZone: 'America/Chicago' });
    const dst = stopTimer(ledger, 's1', '2026-03-08T08:30:00.000Z');
    assert.equal(dst.rawSeconds, 3600);
    assert.equal(dst.minutes, 60);

    // Invalid timezone fails closed
    assert.throws(() => updateSettings(ledger, { timeZone: 'Mars/Olympus_Mons' }), TimeBillingError);
  });

  it('Defect #4 & timeline priority: rejects overlapping equal-priority & 20h floating entries, trims/splits lower-priority passive blocks', () => {
    const ledger = setupBasicLedger();
    // Two 600-min floating manual entries on same day (20h > 16h ceiling) -> rejected fail-closed!
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-01', minutes: 600, description: 'Long day 1' });
    assert.throws(
      () => addTimeEntry(ledger, { staffId: 's1', engagementId: 'e2', date: '2026-03-01', minutes: 600, description: 'Long day 2' }),
      TimeBillingError,
    );

    // Passive block 09:00..11:00 on e1, then explicit timer 09:30..10:00 on e2 -> splits passive into [09:00..09:30] and [10:00..11:00]!
    startPassiveSession(ledger, { staffId: 's1', engagementId: 'e1', description: 'File open', startedAt: '2026-03-02T15:00:00.000Z' });
    stopPassiveSession(ledger, 's1', '2026-03-02T17:00:00.000Z');
    startTimer(ledger, { staffId: 's1', engagementId: 'e2', description: 'Explicit timer', startedAt: '2026-03-02T15:30:00.000Z' });
    stopTimer(ledger, 's1', '2026-03-02T16:00:00.000Z');
    const mar2 = ledger.timeEntries.filter((e) => e.localDate === '2026-03-02' && e.reviewState !== 'dismissed');
    assert.equal(mar2.length, 3);
    const totalMar2Secs = mar2.reduce((acc, e) => acc + e.rawSeconds, 0);
    assert.equal(totalMar2Secs, 7200); // exact 2h conserved, zero double-counting!

    // Overlapping manual entry over timer trims timer; overlapping manual over manual fails closed
    addTimeEntry(ledger, {
      staffId: 's1', engagementId: 'e1', source: 'manual',
      startedAt: '2026-03-02T15:30:00.000Z', endedAt: '2026-03-02T16:00:00.000Z', description: 'Manual override',
    });
    assert.throws(() => addTimeEntry(ledger, {
      staffId: 's1', engagementId: 'e2', source: 'manual',
      startedAt: '2026-03-02T15:45:00.000Z', endedAt: '2026-03-02T16:15:00.000Z', description: 'Double count manual',
    }), TimeBillingError);

    // Passive cannot bypass review
    assert.throws(() => addTimeEntry(ledger, {
      staffId: 's1', engagementId: 'e1', date: '2026-03-03', minutes: 30, source: 'passive', reviewState: 'approved', description: 'Sneak',
    }), TimeBillingError);
  });

  it('routes uncoded/unassigned time to internal overhead and reconciles Client/Job + Overhead = Total Paid Time', () => {
    const ledger = setupBasicLedger();
    const clientEntry = addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-03-04', minutes: 180, description: 'Client return' });
    const uncoded = addTimeEntry(ledger, { staffId: 's1', date: '2026-03-04', minutes: 60, description: 'Uncoded office time' });
    assert.equal(uncoded.engagementId, OVERHEAD_ENGAGEMENT_ID);
    assert.equal(uncoded.billable, false);
    assert.equal(uncoded.amountCents, 0);
    assert.ok(uncoded.costCents > 0);
    assert.equal(clientEntry.billable, true);

    const recon = computePaidTimeReconciliation(ledger, '2026-03-04');
    assert.equal(recon.length, 1);
    assert.equal(recon[0]?.clientJobSeconds, 10_800);
    assert.equal(recon[0]?.overheadSeconds, 3600);
    assert.equal(recon[0]?.totalPaidSeconds, 14_400);
    assert.equal(recon[0]?.uncodedOverheadRatioBps, 2500); // 25.00%
  });
});
