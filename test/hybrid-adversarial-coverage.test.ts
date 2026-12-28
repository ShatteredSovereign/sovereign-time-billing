import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  TimeBillingError,
  addBillingCode,
  addClient,
  addEngagement,
  addStaff,
  addTimeEntry,
  addWorkTarget,
  adjustBilledTime,
  applyBusinessPreset,
  applyOwnerWipBillingAction,
  approveWorkTarget,
  archiveBillingCode,
  assertIanaTimeZone,
  assertIsoTimestamp,
  carveOutTimeEntry,
  computeElapsedRawSeconds,
  computeSecondsAmountCents,
  createEmptyLedger,
  createStandaloneContext,
  generateEngagementInvoice,
  getBusinessPreset,
  interruptActiveWork,
  reactivateBillingCode,
  reallocateTimeEntry,
  recordActivityHeartbeat,
  recoverCrashedSessions,
  resolveIdleGap,
  resolveRunawayEntry,
  resumeInterruptedWork,
  roundSecondsToIncrementMinutes,
  setEngagementBenchmark,
  setWipHoldState,
  startPassiveSession,
  startTimer,
  stopPassiveSession,
  toLocalDateInZone,
  transitionTimeReviewState,
  updateSettings,
} from '../src/index.ts';
import { runCli } from '../src/cli/main.ts';

const ownerCtx = createStandaloneContext('Tolbert CPAs', 2026);

function makeLedger() {
  const ledger = createEmptyLedger();
  addClient(ledger, { id: 'c1', name: 'Alpha' });
  addClient(ledger, { id: 'c2', name: 'Beta' });
  addStaff(ledger, { id: 's1', name: 'Pat CPA', title: 'Partner', standardRateCents: 20000, costRateCents: 8000 });
  addEngagement(ledger, { id: 'e1', clientId: 'c1', name: 'Tax', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
  addEngagement(ledger, { id: 'e2', clientId: 'c2', name: 'Audit', type: 'audit', billingModel: 'hourly', taxYear: 2026 });
  return ledger;
}

describe('adversarial, fault-injection, and full branch coverage for hybrid time-billing', () => {
  it('validates core/time.ts and core/money.ts fail-closed guards', () => {
    assert.throws(() => assertIanaTimeZone('   '), TimeBillingError);
    assert.throws(() => assertIanaTimeZone('Invalid/Zone'), TimeBillingError);
    assert.throws(() => assertIsoTimestamp('2026-03-01T12:00:00'), TimeBillingError);
    assert.throws(() => assertIsoTimestamp('not-a-dateZ'), TimeBillingError);
    assert.throws(() => toLocalDateInZone(Number.NaN, 'America/Chicago'), TimeBillingError);
    assert.throws(() => computeElapsedRawSeconds('2026-03-01T12:00:00Z', '2026-03-01T11:00:00Z'), TimeBillingError);
    assert.equal(roundSecondsToIncrementMinutes(0, 6), 0);
    assert.equal(roundSecondsToIncrementMinutes(61, 6), 6);
    assert.throws(() => roundSecondsToIncrementMinutes(-1, 6), TimeBillingError);
    assert.throws(() => roundSecondsToIncrementMinutes(60, 0), TimeBillingError);
    assert.throws(() => computeSecondsAmountCents(-5, 20000), TimeBillingError);
  });

  it('exercises presets, settings, codes, targets, and timeline left/right/full-cover/yielded trims', () => {
    const ledger = makeLedger();
    assert.throws(() => getBusinessPreset('nope' as never), TimeBillingError);
    const nextSettings = updateSettings(ledger, {
      timeZone: 'America/New_York', firmDefaultRateCents: 25000, billingIncrementMinutes: 15,
      minCaptureSeconds: 10, maxSessionSeconds: 36000, idleThresholdSeconds: 600,
      maxDailyManualMinutes: 1000, largeAdjustmentThresholdMinutes: 20,
    });
    assert.equal(nextSettings.billingIncrementMinutes, 15);
    applyBusinessPreset(ledger, 'cpa_firm');
    applyBusinessPreset(ledger, 'cpa_firm'); // idempotent seed
    applyBusinessPreset(ledger, 'bookkeeping_practice');
    applyBusinessPreset(ledger, 'field_service');
    applyBusinessPreset(ledger, 'general_service');

    // Codes & targets error branches
    addBillingCode(ledger, { id: 'bc1', code: 'TAX', name: 'Tax', category: 'billable' });
    assert.throws(() => addBillingCode(ledger, { id: 'bc1', code: 'TAX', name: 'Dup', category: 'billable' }), TimeBillingError);
    assert.throws(() => archiveBillingCode(ledger, 'missing'), TimeBillingError);
    assert.throws(() => reactivateBillingCode(ledger, 'missing'), TimeBillingError);
    addWorkTarget(ledger, { id: 'wt1', engagementId: 'e1', kind: 'phase', code: 'P1', name: 'Phase 1' });
    assert.throws(() => addWorkTarget(ledger, { id: 'wt1', engagementId: 'e1', kind: 'phase', code: 'P1', name: 'Dup' }), TimeBillingError);
    assert.throws(() => addWorkTarget(ledger, { id: 'wt2', engagementId: 'missing', kind: 'phase', code: 'P2', name: 'Bad' }), TimeBillingError);
    assert.throws(() => approveWorkTarget(ledger, 'missing'), TimeBillingError);

    // Closed/archived engagement rejected
    ledger.engagements[0] = { ...ledger.engagements[0]!, status: 'archived' };
    assert.throws(() => startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Archived' }), TimeBillingError);
    ledger.engagements[0] = { ...ledger.engagements[0], status: 'active' };

    // Timeline trim variants: right-edge trim, left-edge trim, full-cover dismissal, and fully-yielded passive
    startPassiveSession(ledger, { staffId: 's1', engagementId: 'e1', description: 'P1', startedAt: '2026-04-01T14:00:00Z' });
    stopPassiveSession(ledger, 's1', '2026-04-01T15:00:00Z');
    // Right-edge trim (14:30..15:30 cuts right half of 14:00..15:00)
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e2', source: 'manual', startedAt: '2026-04-01T14:30:00Z', endedAt: '2026-04-01T15:30:00Z', description: 'Right cut' });
    // Left-edge trim (13:30..14:15 cuts left half of 14:00..14:30)
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e2', source: 'manual', startedAt: '2026-04-01T13:30:00Z', endedAt: '2026-04-01T14:15:00Z', description: 'Left cut' });
    // Full-cover dismissal (14:15..14:30)
    addTimeEntry(ledger, { staffId: 's1', engagementId: 'e2', source: 'manual', startedAt: '2026-04-01T14:15:00Z', endedAt: '2026-04-01T14:30:00Z', description: 'Full cover' });
    // Fully-yielded passive inside existing manual 14:30..15:30
    const yielded = addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', source: 'passive', startedAt: '2026-04-01T14:40:00Z', endedAt: '2026-04-01T14:50:00Z', description: 'Yielded' });
    assert.equal(yielded.reviewState, 'dismissed');
  });

  it('exercises timer interrupt/resume, idle reassign/trim_discard, crash recovery on timer, carve/adjust/workbench/discount errors', () => {
    const ledger = makeLedger();
    // Interrupting an explicit TIMER (not passive) + resuming it
    startTimer(ledger, { staffId: 's1', engagementId: 'e1', description: 'Timer A', startedAt: '2026-04-02T14:00:00Z', workLocation: 'office', crewTag: 'Team1', equipmentTag: 'Lap1' });
    interruptActiveWork(ledger, { staffId: 's1', engagementId: 'e2', description: 'Call B', atIso: '2026-04-02T14:20:00Z' });
    const res = resumeInterruptedWork(ledger, 's1', '2026-04-02T14:35:00Z');
    assert.equal(res.interruptionEntry.engagementId, 'e2');
    assert.equal(ledger.activeTimers.length, 1);

    // Idle prompt reassign + trim_discard + error branches
    const hb1 = recordActivityHeartbeat(ledger, { staffId: 's1', atIso: '2026-04-02T15:00:00Z' });
    const p1 = hb1.idlePrompt;
    assert.ok(p1 !== null);
    resolveIdleGap(ledger, { promptId: p1.id, action: 'reassign', targetEngagementId: 'e2', description: 'Phone call' });
    assert.throws(() => resolveIdleGap(ledger, { promptId: p1.id, action: 'keep' }), TimeBillingError);
    assert.throws(() => resolveIdleGap(ledger, { promptId: 'missing', action: 'keep' }), TimeBillingError);

    const hb2 = recordActivityHeartbeat(ledger, { staffId: 's1', atIso: '2026-04-02T15:30:00Z' });
    resolveIdleGap(ledger, { promptId: hb2.idlePrompt!.id, action: 'trim_discard' });

    // Crash recovery closes active timer when no journal exists
    const rec = recoverCrashedSessions(ledger);
    assert.equal(rec.length, 1);
    assert.ok(rec[0]?.integrityFlags.includes('crash_recovered'));

    // Carve-out, transition, runaway error paths
    const floating = addTimeEntry(ledger, { staffId: 's1', engagementId: 'e1', date: '2026-04-03', minutes: 60, description: 'Floating' });
    assert.throws(() => carveOutTimeEntry(ledger, { entryId: floating.id, cutStartIso: '2026-04-03T14:00:00Z', cutEndIso: '2026-04-03T14:15:00Z', description: 'x', reason: 'y' }), TimeBillingError);
    assert.throws(() => carveOutTimeEntry(ledger, { entryId: 'missing', cutStartIso: '2026-04-03T14:00:00Z', cutEndIso: '2026-04-03T14:15:00Z', description: 'x', reason: 'y' }), TimeBillingError);
    assert.throws(() => transitionTimeReviewState(ledger, floating.id, 'confirmed', ownerCtx), TimeBillingError);
    assert.throws(() => resolveRunawayEntry(ledger, { entryId: 'missing', action: 'keep', reason: 'x' }), TimeBillingError);
    assert.throws(() => resolveRunawayEntry(ledger, { entryId: floating.id, action: 'trim', reason: 'bad' }), TimeBillingError);
    resolveRunawayEntry(ledger, { entryId: floating.id, action: 'reassign', targetEngagementId: 'e2', reason: 'wrong client' });
    resolveRunawayEntry(ledger, { entryId: floating.id, action: 'keep', reason: 'actually worked' });
    resolveRunawayEntry(ledger, { entryId: floating.id, action: 'discard', reason: 'forgot timer' });

    // Workbench target_amount, target_minutes, no-benchmark error, carved reallocation, flat_cents & invalid discounts
    assert.throws(() => applyOwnerWipBillingAction(ledger, { engagementId: 'e1', date: '2026-04-05', mode: 'match_prior_year', reason: 'efficiency', memo: 'No benchmark' }, ownerCtx), TimeBillingError);
    setEngagementBenchmark(ledger, { engagementId: 'e1', priorYearMinutes: 60, priorYearBilledCents: 20000, annualAdjustmentPct: 10, scopeStatus: 'same_scope' });
    applyOwnerWipBillingAction(ledger, { engagementId: 'e1', date: '2026-04-05', mode: 'target_amount', targetBilledCents: 25000, reason: 'partner-discretion', memo: 'Target amount' }, ownerCtx);
    applyOwnerWipBillingAction(ledger, { engagementId: 'e1', date: '2026-04-05', mode: 'target_minutes', targetBilledMinutes: 90, reason: 'efficiency', memo: 'Target minutes' }, ownerCtx);
    assert.throws(() => applyOwnerWipBillingAction(ledger, { engagementId: 'e1', date: '2026-04-05', mode: 'target_amount', reason: 'efficiency', memo: 'Missing cents' }, ownerCtx), TimeBillingError);
    assert.throws(() => applyOwnerWipBillingAction(ledger, { engagementId: 'e1', date: '2026-04-05', mode: 'target_minutes', reason: 'efficiency', memo: 'Missing mins' }, ownerCtx), TimeBillingError);
    assert.throws(() => applyOwnerWipBillingAction(ledger, { engagementId: 'missing', date: '2026-04-05', mode: 'match_prior_year', reason: 'efficiency', memo: 'Missing eng' }, ownerCtx), TimeBillingError);

    const intervalE = addTimeEntry(ledger, { staffId: 's1', engagementId: 'e2', startedAt: '2026-04-04T14:00:00Z', endedAt: '2026-04-04T16:00:00Z', description: 'Carve realloc' });
    const carvedRealloc = reallocateTimeEntry(ledger, { entryId: intervalE.id, cutStartIso: '2026-04-04T14:30:00Z', cutEndIso: '2026-04-04T15:00:00Z', targetEngagementId: 'e1', reason: 'Partial realloc' }, ownerCtx);
    assert.equal(carvedRealloc.engagementId, 'e1');

    // Invalid percent discount fails closed; valid flat_cents discount succeeds
    assert.throws(() => generateEngagementInvoice(ledger, {
      engagementId: 'e2', issueDate: '2026-04-10', dueDate: '2026-05-10', discount: { kind: 'percent', value: 100, reason: 'courtesy' },
    }, ownerCtx), TimeBillingError);
    assert.throws(() => generateEngagementInvoice(ledger, {
      engagementId: 'e2', issueDate: '2026-04-10', dueDate: '2026-05-10', discount: { kind: 'flat_cents', value: 99999999, reason: 'courtesy' },
    }, ownerCtx), TimeBillingError);
    const invFlat = generateEngagementInvoice(ledger, {
      engagementId: 'e2', issueDate: '2026-04-10', dueDate: '2026-05-10', discount: { kind: 'flat_cents', value: 5000, reason: 'legacy_client', memo: 'Long-time client' },
    }, ownerCtx);
    assert.equal(invFlat.discountCents, 5000);
    // Billed entry cannot be held, adjusted, or reallocated
    assert.throws(() => setWipHoldState(ledger, [intervalE.id], true, ownerCtx), TimeBillingError);
    assert.throws(() => adjustBilledTime(ledger, { entryId: intervalE.id, billedMinutes: 10, reason: 'Too late' }), TimeBillingError);
    assert.throws(() => reallocateTimeEntry(ledger, { entryId: intervalE.id, targetEngagementId: 'e1', reason: 'Too late' }, ownerCtx), TimeBillingError);

    // Not-found guards
    assert.throws(() => interruptActiveWork(ledger, { staffId: 's1', description: 'None' }), TimeBillingError);
    assert.throws(() => resumeInterruptedWork(ledger, 's1'), TimeBillingError);
    assert.throws(() => recordActivityHeartbeat(ledger, { staffId: 's1' }), TimeBillingError);
    assert.throws(() => stopPassiveSession(ledger, 's1'), TimeBillingError);
  });

  it('exercises all CLI subcommands for cli-hybrid, cli-review, and cli-workbench', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-cli-all-'));
    try {
      const exec = async (argv: string[]) => {
        let out = '';
        let err = '';
        const code = await runCli([...argv, '--data-dir', dir], {
          stdout: (s) => { out += s; }, stderr: (s) => { err += s; },
          facts: { stdoutIsTty: false, stdinIsTty: false, argv: [], env: {} }, isStderrTty: false,
        });
        return { code, out, err };
      };
      const ok = async (argv: string[]) => {
        const r = await exec(argv);
        assert.equal(r.code, 0, `CLI failed (${argv.join(' ')}): ${r.err}`);
        return JSON.parse(r.out) as Record<string, unknown>;
      };

      await ok(['init']);
      await ok(['preset', 'list']);
      await ok(['preset', 'apply', '--id', 'construction_contractor']);
      await ok(['code', 'add', '--id', 'c1', '--code', 'LAB', '--name', 'Labor', '--rate', '150.00']);
      await ok(['code', 'list']);
      await ok(['code', 'archive', '--id', 'c1']);
      await ok(['client', 'add', '--id', 'cl1', '--name', 'Acme']);
      await ok(['client', 'add', '--id', 'cl2', '--name', 'Beta']);
      await ok(['staff', 'add', '--id', 's1', '--name', 'Lee', '--rate', '200.00', '--cost-rate', '80.00']);
      await ok(['staff', 'add', '--id', 's2', '--name', 'Sam', '--rate', '150.00', '--cost-rate', '60.00']);
      await ok(['engagement', 'add', '--id', 'e1', '--client', 'cl1', '--name', 'Job 1', '--type', 'tax', '--year', '2026']);
      await ok(['engagement', 'add', '--id', 'e2', '--client', 'cl2', '--name', 'Job 2', '--type', 'audit', '--year', '2026']);
      await ok(['target', 'add', '--id', 'co1', '--engagement', 'e1', '--kind', 'change_order', '--code', 'CO1', '--name', 'Pad']);
      await ok(['target', 'list']);
      await ok(['target', 'approve', '--id', 'co1']);

      // Passive + interrupt + resume + heartbeat + idle-resolve + recover
      // Timestamps are relative to the passive session's real startedAt (wall clock), so this
      // test does not break once the calendar moves past a hardcoded date.
      const baseMs = Date.now() + 60_000;
      const at = (minutes: number): string => new Date(baseMs + minutes * 60_000).toISOString();
      await ok(['passive', 'start', '--staff', 's1', '--engagement', 'e1', '--desc', 'Job 1 file']);
      await ok(['interrupt', 'start', '--staff', 's1', '--engagement', 'e2', '--desc', 'Phone call', '--at', at(0)]);
      await ok(['interrupt', 'resume', '--staff', 's1', '--at', at(15)]);
      const hb = await ok(['interrupt', 'heartbeat', '--staff', 's1', '--at', at(45)]) as { idlePrompt: { id: string } };
      await ok(['review', 'idle-resolve', '--id', hb.idlePrompt.id, '--action', 'trim_discard', '--reason', 'Break']);
      const rec = await ok(['interrupt', 'recover']) as unknown as { id: string }[];
      assert.equal(rec.length, 1);

      // Review resolve, approve, adjust, carve
      await ok(['review', 'resolve', '--id', rec[0]!.id, '--action', 'trim', '--minutes', '20', '--reason', 'Actual']);
      await ok(['review', 'approve', '--id', rec[0]!.id]);
      await ok(['review', 'adjust', '--id', rec[0]!.id, '--minutes', '15', '--reason', 'Write-down']);
      await ok(['review', 'carve', '--id', rec[0]!.id, '--start', at(16), '--end', at(20), '--engagement', 'e2', '--desc', 'Call', '--reason', 'Interrupted']);

      // Workbench benchmark, bill, hold, release, reallocate
      const te = await ok(['time', 'add', '--staff', 's1', '--engagement', 'e1', '--date', '2026-04-11', '--minutes', '120', '--desc', 'Fieldwork']);
      await ok(['workbench', 'benchmark', '--engagement', 'e1', '--prior-minutes', '60', '--prior-billed', '200.00', '--annual-pct', '5', '--scope', 'same_scope']);
      await ok(['workbench', 'bill', '--engagement', 'e1', '--date', '2026-04-12', '--mode', 'match_prior_year', '--reason', 'efficiency', '--memo', 'Snap PY+5%']);
      await ok(['workbench', 'hold', '--ids', String(te.id)]);
      await ok(['workbench', 'release', '--ids', String(te.id)]);
      await ok(['workbench', 'view', '--engagement', 'e1']);
      await ok(['workbench', 'reallocate', '--id', String(te.id), '--engagement', 'e2', '--reason', 'Wrong job']);
      await ok(['passive', 'start', '--staff', 's2', '--engagement', 'e1', '--desc', 'Stop test']);
      await ok(['passive', 'stop', '--staff', 's2']);
      await ok(['review', 'queue']);
      await ok(['review', 'reconcile']);

      // Invalid subcommand & missing flag error checks
      assert.equal((await exec(['code', 'bad'])).code, 1);
      assert.equal((await exec(['preset', 'bad'])).code, 1);
      assert.equal((await exec(['target', 'bad'])).code, 1);
      assert.equal((await exec(['passive', 'bad'])).code, 1);
      assert.equal((await exec(['interrupt', 'bad'])).code, 1);
      assert.equal((await exec(['review', 'bad'])).code, 1);
      assert.equal((await exec(['workbench', 'bad'])).code, 1);
      assert.equal((await exec(['workbench', 'view'])).code, 1);
      assert.equal((await exec(['review', 'approve'])).code, 1);
      assert.equal((await exec(['workbench', 'hold'])).code, 1);
      assert.equal((await exec(['code', 'archive'])).code, 1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
