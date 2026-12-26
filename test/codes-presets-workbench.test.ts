import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  OVERHEAD_ENGAGEMENT_ID,
  TimeBillingError,
  addBillingCode,
  addClient,
  addEngagement,
  addStaff,
  addTimeEntry,
  addWorkTarget,
  applyBusinessPreset,
  applyOwnerWipBillingAction,
  approveWorkTarget,
  archiveBillingCode,
  buildWipWorkbenchRow,
  computeSeparatedRealization,
  createEmptyLedger,
  createStandaloneContext,
  generateEngagementInvoice,
  listBusinessPresets,
  reactivateBillingCode,
  reallocateTimeEntry,
  resolveRateForWork,
  setEngagementBenchmark,
  setRateOverride,
  setWipHoldState,
  startTimeBillingServer,
} from '../src/index.ts';
import { runCli } from '../src/cli/main.ts';

const ownerCtx = createStandaloneContext('Tolbert CPAs', 2026);

describe('owner billing codes, effective-dated rates, cross-industry presets, WIP Billing Workbench & commercial discounts', () => {
  it('enforces soft-archived codes, requireMemo, effective-dated rate precedence, and construction presets + change orders', () => {
    const ledger = createEmptyLedger();
    assert.equal(listBusinessPresets().length, 5);
    const preset = applyBusinessPreset(ledger, 'construction_contractor');
    assert.equal(preset.enableChangeOrders, true);
    assert.equal(preset.enableCrewAndEquipment, true);

    addClient(ledger, { id: 'c1', name: 'Gulf Coast GC' });
    addStaff(ledger, { id: 's1', name: 'Foreman Lee', title: 'Lead', standardRateCents: 15000, costRateCents: 6500 });
    addEngagement(ledger, { id: 'j1', clientId: 'c1', name: 'Warehouse Build', type: 'advisory', billingModel: 'hourly', taxYear: 2026 });

    const framing = addBillingCode(ledger, {
      id: 'code-frame', code: 'FRAMING', name: 'Structural Framing', category: 'billable',
      defaultRateCentsPerHour: 18000, requireMemo: true, defaultWorkLocation: 'field',
    });
    // requireMemo enforced
    assert.throws(() => addTimeEntry(ledger, { staffId: 's1', engagementId: 'j1', date: '2026-03-01', minutes: 60, billingCodeId: framing.id, description: 'ok' }), TimeBillingError);

    // Effective-dated precedence: engagement+code > client+code > engagement > client > code_default > staff_default > firm_default
    assert.equal(resolveRateForWork(ledger, { staffId: 's1', engagementId: 'j1', asOfDate: '2026-03-01', billingCodeId: framing.id }), 18000);
    setRateOverride(ledger, { id: 'ro-cc', staffId: 's1', clientId: 'c1', billingCodeId: framing.id, rateCentsPerHour: 21000, effectiveDate: '2026-03-10' });
    assert.equal(resolveRateForWork(ledger, { staffId: 's1', engagementId: 'j1', asOfDate: '2026-03-05', billingCodeId: framing.id }), 18000); // historical untouched!
    assert.equal(resolveRateForWork(ledger, { staffId: 's1', engagementId: 'j1', asOfDate: '2026-03-12', billingCodeId: framing.id }), 21000);

    // Pending change order excluded from billable totals until approved + crew/equipment tagging
    const co = addWorkTarget(ledger, { id: 'co-1', engagementId: 'j1', kind: 'change_order', code: 'CO-01', name: 'Extra concrete pad' });
    assert.equal(co.status, 'pending_authorization');
    const pendingEntry = addTimeEntry(ledger, {
      staffId: 's1', engagementId: 'j1', date: '2026-03-12', minutes: 120, billingCodeId: framing.id,
      workTargetId: co.id, workLocation: 'field', crewTag: 'Crew-Alpha', equipmentTag: 'SkidSteer-02',
      description: 'Poured extra concrete pad per verbal request',
    });
    assert.equal(pendingEntry.billable, false);
    assert.equal(pendingEntry.needsReview, true);
    approveWorkTarget(ledger, co.id);

    // Soft-archive blocks new entries while historical rate lookup still works
    archiveBillingCode(ledger, framing.id);
    assert.throws(() => addTimeEntry(ledger, {
      staffId: 's1', engagementId: 'j1', date: '2026-03-15', minutes: 60, billingCodeId: framing.id, description: 'New work on archived code',
    }), TimeBillingError);
    assert.equal(resolveRateForWork(ledger, { staffId: 's1', engagementId: 'j1', asOfDate: '2026-03-05', billingCodeId: framing.id }), 18000);
    reactivateBillingCode(ledger, framing.id);
  });

  it('Owner WIP Billing Workbench: 10h on 2h client snaps to Prior Year + 5% (honest 21% realization), scope-expanded bills above PY, hold/release, reallocate, and separated commercial discounts', () => {
    const ledger = createEmptyLedger();
    addClient(ledger, { id: 'c1', name: 'Legacy 1040 Client' });
    addClient(ledger, { id: 'c2', name: 'Nonprofit Review Client' });
    addStaff(ledger, { id: 's1', name: 'Staff A', title: 'Associate', standardRateCents: 20000, costRateCents: 7500 });
    addEngagement(ledger, { id: 'e1', clientId: 'c1', name: '2026 1040', type: 'tax', billingModel: 'hourly', taxYear: 2026 });
    addEngagement(ledger, { id: 'e2', clientId: 'c2', name: '2026 Review', type: 'audit', billingModel: 'hourly', taxYear: 2026 });

    // Scenario 1: Prior year was 2h ($400), +5% annual target = $420 (42000c). Staff A spends 10h ($2,000 standard WIP, $750 cost).
    setEngagementBenchmark(ledger, {
      engagementId: 'e1', priorYearMinutes: 120, priorYearBilledCents: 40000, annualAdjustmentPct: 5,
      scopeStatus: 'same_scope', scopeChangeNote: 'Same simple W-2 return',
    });
    const tenHours = addTimeEntry(ledger, {
      staffId: 's1', engagementId: 'e1', date: '2026-03-10', minutes: 600, description: 'Staff A learning curve',
    });
    const snap = applyOwnerWipBillingAction(ledger, {
      engagementId: 'e1', date: '2026-03-15', mode: 'match_prior_year', reason: 'efficiency', memo: 'Snap to PY + 5% due to staff training curve',
    }, ownerCtx);
    assert.equal(snap.workbench.proposedBilledCents, 42000);
    assert.equal(snap.workbench.actualRawSeconds, 36000); // 10h untouched!
    assert.equal(snap.workbench.actualCostCents, 75000); // $750 cost untouched!
    assert.equal(snap.workbench.realizationBps, 2100); // honest 21.00% realization!
    assert.equal(snap.workbench.effectiveHourlyRateCents, 4200); // $42/hr effective!
    assert.equal(tenHours.rawSeconds, 36000);

    // Scenario 2: Scope-expanded Review client + Hold/Release WIP + Separate Nonprofit 10% Commercial Discount
    setEngagementBenchmark(ledger, {
      engagementId: 'e2', priorYearMinutes: 240, priorYearBilledCents: 80000, annualAdjustmentPct: 5,
      scopeStatus: 'scope_expanded', scopeChangeNote: 'Added full financial Review for bank loan',
    });
    const rev1 = addTimeEntry(ledger, { staffId: 's1', engagementId: 'e2', date: '2026-03-12', minutes: 300, description: 'Review fieldwork' });
    const rev2 = addTimeEntry(ledger, { staffId: 's1', engagementId: 'e2', date: '2026-03-13', minutes: 120, description: 'Next-cycle follow-up' });

    // Hold rev2 so it defers to next billing cycle without write-off
    setWipHoldState(ledger, [rev2.id], true, ownerCtx);
    const wbBefore = buildWipWorkbenchRow(ledger, 'e2', '2026-03-15');
    assert.equal(wbBefore.heldEntryIds.length, 1);
    assert.equal(wbBefore.standardWipCents, 100000); // only rev1 ($1,000)

    // Invoice e2 with explicit 10% Nonprofit Commercial Discount (separate from WIP efficiency!)
    const inv2 = generateEngagementInvoice(ledger, {
      engagementId: 'e2', issueDate: '2026-03-15', dueDate: '2026-04-15',
      discount: { kind: 'percent', value: 10, reason: 'nonprofit', memo: '501(c)(3) community discount' },
    }, ownerCtx);
    assert.equal(inv2.subtotalCents, 100000);
    assert.equal(inv2.discountCents, 10000);
    assert.equal(inv2.totalCents, 90000);
    assert.equal(inv2.balanceCents, 90000);
    assert.ok(inv2.lines.some((l) => l.kind === 'discount' && l.amountCents === -10000));

    // Separated Realization Report proves staff efficiency (100%) is kept strictly separate from commercial discount (90%)!
    const sepE2 = computeSeparatedRealization(ledger, 'e2');
    assert.equal(sepE2.wipEfficiencyAdjustmentCents, 0);
    assert.equal(sepE2.clientDiscountCents, 10000);
    assert.equal(sepE2.staffEfficiencyRealizationBps, 10000); // 100.00% staff efficiency!
    assert.equal(sepE2.netCommercialRealizationBps, 9000); // 90.00% after nonprofit discount!

    // Release hold & reallocate rev2 to Firm Overhead (training)
    setWipHoldState(ledger, [rev2.id], false, ownerCtx);
    const moved = reallocateTimeEntry(ledger, { entryId: rev2.id, targetEngagementId: null, reason: 'Internal training time' }, ownerCtx);
    assert.equal(moved.engagementId, OVERHEAD_ENGAGEMENT_ID);
    assert.equal(moved.billable, false);
    assert.ok(rev1.id.length > 0);
  });

  it('exercises hybrid CLI subcommands and Web UI /api/review-queue & /api/codes endpoints', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stb-hybrid-cli-'));
    try {
      const run = async (argv: string[]) => {
        let out = '';
        let err = '';
        const code = await runCli([...argv, '--data-dir', dir], {
          stdout: (s) => { out += s; }, stderr: (s) => { err += s; },
          facts: { stdoutIsTty: false, stdinIsTty: false, argv: [], env: {} }, isStderrTty: false,
        });
        assert.equal(code, 0, `CLI failed: ${err}`);
        return JSON.parse(out) as unknown;
      };
      await run(['init']);
      await run(['preset', 'apply', '--id', 'cpa_firm']);
      await run(['code', 'add', '--id', 'c-adv', '--code', 'ADV', '--name', 'Tax Advisory', '--rate', '300.00']);
      await run(['client', 'add', '--id', 'c1', '--name', 'Delta LLC']);
      await run(['staff', 'add', '--id', 's1', '--name', 'Pat CPA', '--rate', '250.00', '--cost-rate', '90.00']);
      await run(['engagement', 'add', '--id', 'e1', '--client', 'c1', '--name', '2026 Tax', '--type', 'tax', '--year', '2026']);
      await run(['target', 'add', '--id', 't1', '--engagement', 'e1', '--kind', 'phase', '--code', 'PREP', '--name', 'Preparation']);
      await run(['passive', 'start', '--staff', 's1', '--engagement', 'e1', '--desc', 'Opened tax file']);
      await run(['interrupt', 'heartbeat', '--staff', 's1']);
      const pEntry = await run(['passive', 'stop', '--staff', 's1']) as { id: string };
      assert.ok(pEntry.id.startsWith('te-'));
      await run(['review', 'queue']);
      await run(['review', 'reconcile']);
      await run(['workbench', 'benchmark', '--engagement', 'e1', '--prior-minutes', '120', '--prior-billed', '500.00', '--annual-pct', '5', '--scope', 'same_scope']);
      await run(['workbench', 'view', '--engagement', 'e1']);
      await run(['workbench', 'realization', '--engagement', 'e1']);

      // Verify Web UI endpoints
      const { server, url } = await startTimeBillingServer({ dataDir: join(dir, 'time-billing'), port: 0 });
      try {
        const [htmlRes, qRes, cRes] = await Promise.all([
          fetch(url), fetch(`${url}/api/review-queue`), fetch(`${url}/api/codes`),
        ]);
        assert.equal(htmlRes.status, 200);
        const html = await htmlRes.text();
        assert.ok(html.includes('Owner Review Queue'));
        assert.equal(qRes.status, 200);
        assert.equal(cRes.status, 200);
      } finally {
        await new Promise<void>((r) => { server.close(() => { r(); }); });
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
