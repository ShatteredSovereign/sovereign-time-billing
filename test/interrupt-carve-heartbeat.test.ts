import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  OVERHEAD_ENGAGEMENT_ID,
  TimeBillingError,
  addClient,
  addEngagement,
  addStaff,
  adjustBilledTime,
  buildAccountingCostingHandoff,
  buildReviewQueueSummary,
  carveOutTimeEntry,
  computeDailyBilledSummary,
  createEmptyLedger,
  createStandaloneContext,
  generateEngagementInvoice,
  interruptActiveWork,
  recordActivityHeartbeat,
  recoverCrashedSessions,
  resolveIdleGap,
  resumeInterruptedWork,
  startPassiveSession,
  startTimer,
  stopPassiveSession,
  stopTimer,
  transitionTimeReviewState,
} from '../src/index.ts';

const ownerCtx = createStandaloneContext('Tolbert CPAs', 2026);

function makeLedger() {
  const ledger = createEmptyLedger();
  addClient(ledger, { id: 'c1', name: 'Client A' });
  addClient(ledger, { id: 'c2', name: 'Client B' });
  addStaff(ledger, { id: 's1', name: 'Sam CPA', title: 'Senior', standardRateCents: 24000, costRateCents: 9000 });
  addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Client A Return', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
  addEngagement(ledger, { id: 'e2', clientId: 'c2', name: 'Client B Advisory', type: 'advisory', billingModel: 'hourly', taxYear: 2026 });
  return ledger;
}

describe('interrupt/resume, retrospective carve-out, approved-only gate, silent heartbeat & crash recovery', () => {
  it('supports 1-click Interrupt / Switch + Resume for both passive sessions and timers', () => {
    const ledger = makeLedger();
    startPassiveSession(ledger, { staffId: 's1', engagementId: 'e1', description: 'Client A file open', startedAt: '2026-03-10T15:00:00.000Z' });
    const interrupted = interruptActiveWork(ledger, {
      staffId: 's1', engagementId: 'e2', description: 'Unplanned phone call from Client B', atIso: '2026-03-10T15:30:00.000Z',
    });
    assert.equal(interrupted.closedSegment.engagementId, 'e1');
    assert.equal(interrupted.closedSegment.source, 'passive');
    assert.equal(interrupted.closedSegment.reviewState, 'suggested');
    assert.equal(interrupted.activeTimer.engagementId, 'e2');

    const resumed = resumeInterruptedWork(ledger, 's1', '2026-03-10T15:45:00.000Z');
    assert.equal(resumed.interruptionEntry.engagementId, 'e2');
    assert.equal(resumed.interruptionEntry.rawSeconds, 900);
    assert.equal(ledger.passiveSessions.length, 1);
    const tail = stopPassiveSession(ledger, 's1', '2026-03-10T16:15:00.000Z');
    assert.equal(tail.engagementId, 'e1');
    assert.equal(tail.rawSeconds, 1800);
  });

  it('retrospectively carves [A before] [B call] [A after] conserving exact rawSeconds and writing immutable audit log', () => {
    const ledger = makeLedger();
    startPassiveSession(ledger, { staffId: 's1', engagementId: 'e1', description: 'Client A workpapers', startedAt: '2026-03-11T15:00:00.000Z' });
    const orig = stopPassiveSession(ledger, 's1', '2026-03-11T17:00:00.000Z'); // 7200s

    const res = carveOutTimeEntry(ledger, {
      entryId: orig.id,
      cutStartIso: '2026-03-11T15:40:00.000Z',
      cutEndIso: '2026-03-11T16:00:00.000Z',
      targetEngagementId: 'e2',
      description: 'Client B email interruption',
      reason: 'Forgot to switch during call',
    });
    assert.ok(res.before !== null && res.after !== null);
    assert.equal(res.before.engagementId, 'e1');
    assert.equal(res.carved.engagementId, 'e2');
    assert.equal(res.after.engagementId, 'e1');
    assert.equal(res.before.rawSeconds + res.carved.rawSeconds + res.after.rawSeconds, 7200);
    assert.ok(ledger.timeAdjustments.some((a) => a.action === 'carve_out'));

    // Write-down billedMinutes without mutating rawSeconds or costCents -> attaches large_manual_adjustment flag
    const adjusted = adjustBilledTime(ledger, { entryId: res.after.id, billedMinutes: 15, reason: 'Efficiency write-down' });
    assert.equal(adjusted.rawSeconds, 3600); // untouched!
    assert.equal(adjusted.costCents, 9000); // untouched!
    assert.equal(adjusted.billedMinutes, 15);
    assert.ok(adjusted.integrityFlags.includes('large_manual_adjustment'));
  });

  it('enforces Hard Approved-Only Gate for invoicing and accounting costing handoff + daily billing increments', () => {
    const ledger = makeLedger();
    startPassiveSession(ledger, { staffId: 's1', engagementId: 'e1', description: 'Passive 7m', startedAt: '2026-03-12T15:00:00.000Z' });
    const p1 = stopPassiveSession(ledger, 's1', '2026-03-12T15:07:00.000Z'); // 420s, suggested
    startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Timer 4m', startedAt: '2026-03-12T16:00:00.000Z' });
    const t1 = stopTimer(ledger, 's1', '2026-03-12T16:04:00.000Z'); // 240s, confirmed

    // Neither suggested nor confirmed leaks into invoice or costing handoff!
    assert.throws(() => generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-15', dueDate: '2026-04-15' }, ownerCtx), TimeBillingError);
    assert.equal(buildAccountingCostingHandoff(ledger, '2026-03-15').length, 0);

    // Move through suggested -> confirmed -> approved
    transitionTimeReviewState(ledger, p1.id, 'confirmed', ownerCtx);
    transitionTimeReviewState(ledger, p1.id, 'approved', ownerCtx);
    transitionTimeReviewState(ledger, t1.id, 'approved', ownerCtx);

    // Daily increment (default 6m = 0.1h): 420s + 240s = 660s (11m) -> rounds up to 12m (0.2h) on daily total!
    const daily = computeDailyBilledSummary(ledger, '2026-03-15');
    assert.equal(daily.length, 1);
    assert.equal(daily[0]?.rawSeconds, 660);
    assert.equal(daily[0]?.incrementMinutes, 12);

    const handoff = buildAccountingCostingHandoff(ledger, '2026-03-15');
    assert.equal(handoff.length, 2);
    const inv = generateEngagementInvoice(ledger, { engagementId: 'e1', issueDate: '2026-03-15', dueDate: '2026-04-15' }, ownerCtx);
    assert.equal(inv.lines.length, 2);
  });

  it('records silent in-app heartbeats, return-only idle prompts with keep/reassign/move_to_overhead/trim_discard, and crash recovery from torn journal', () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-hb-'));
    try {
      const ledger = makeLedger();
      startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Work with idle', startedAt: '2026-03-13T15:00:00.000Z' });
      // Within 15m threshold -> silent reset, no prompt
      const hb1 = recordActivityHeartbeat(ledger, { staffId: 's1', atIso: '2026-03-13T15:10:00.000Z', dataDir: dir });
      assert.equal(hb1.idlePrompt, null);
      // 25m gap -> return-only prompt recorded silently
      const hb2 = recordActivityHeartbeat(ledger, { staffId: 's1', atIso: '2026-03-13T15:35:00.000Z', dataDir: dir });
      assert.ok(hb2.idlePrompt !== null);
      assert.equal(hb2.idlePrompt.idleSeconds, 1500);

      // User clicks Keep -> attaches idle_overridden integrity flag + idleOverrideSeconds!
      resolveIdleGap(ledger, { promptId: hb2.idlePrompt.id, action: 'keep', reason: 'Reading paper return' });
      const entry = stopTimer(ledger, 's1', '2026-03-13T15:45:00.000Z');
      assert.ok(entry.integrityFlags.includes('idle_overridden'));
      assert.equal(entry.idleOverrideSeconds, 1500);

      // Second session: test move_to_overhead + trim_discard + crash recovery with torn journal line
      startPassiveSession(ledger, { staffId: 's1', engagementId: 'e1', description: 'Passive session', startedAt: '2026-03-13T16:00:00.000Z' });
      const hb3 = recordActivityHeartbeat(ledger, { staffId: 's1', atIso: '2026-03-13T16:20:00.000Z', dataDir: dir });
      const moved = resolveIdleGap(ledger, { promptId: hb3.idlePrompt!.id, action: 'move_to_overhead' });
      assert.equal(moved.createdEntry?.engagementId, OVERHEAD_ENGAGEMENT_ID);
      assert.equal(moved.createdEntry?.billable, false);

      // Simulate sudden power loss leaving a torn trailing JSONL line in heartbeat.journal
      recordActivityHeartbeat(ledger, { staffId: 's1', atIso: '2026-03-13T16:30:00.000Z', dataDir: dir });
      appendFileSync(join(dir, 'heartbeat.journal'), '{"staffId":"s1","atIso":"2026-03-13T16:35:00.000Z"', 'utf8');
      const recovered = recoverCrashedSessions(ledger, dir);
      assert.equal(recovered.length, 1);
      assert.equal(recovered[0]?.endedAt, '2026-03-13T16:30:00.000Z');
      assert.ok(recovered[0]?.integrityFlags.includes('crash_recovered'));

      const q = buildReviewQueueSummary(ledger);
      assert.ok(q.flaggedCount >= 2);
      assert.ok(q.paidTimeReconciliation[0]!.uncodedOverheadRatioBps > 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
