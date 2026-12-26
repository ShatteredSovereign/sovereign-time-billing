/**
 * Owner WIP Billing Workbench: prior-year comparison, annual % target fee, scope status,
 * and non-destructive write-up / write-down (never mutates staff rawSeconds or costCents).
 */
import { randomUUID } from 'node:crypto';
import {
  assertCents,
  assertInSet,
  assertIsoDate,
  assertNonEmptyText,
  assertNonNegativeCents,
  computePercentBps,
  computeTimeAmountCents,
  fail,
  sumCents,
} from '../core/index.ts';
import { assertSeatPermission, type SuiteContextState } from '../module-contract/index.ts';
import { appendAuditEvent } from './store.ts';
import { recordTimeAdjustment } from './timeline.ts';
import type {
  Engagement,
  EngagementBenchmark,
  ScopeStatus,
  TimeBillingLedger,
  TimeEntry,
  WipAdjustment,
  WipAdjustmentReason,
} from './types.ts';

const BPS_BASE = 10_000;
const HALF_BPS = 5000;
const SECONDS_PER_HOUR = 3600;
const MAX_NOTE_LEN = 300;
const PCT_TO_BPS = 100;
const MIN_ADJ_BPS = -9000;
const MAX_ADJ_BPS = 50_000;

const SCOPE_STATUSES: ReadonlySet<ScopeStatus> = new Set([
  'same_scope', 'scope_expanded', 'scope_reduced', 'new_engagement',
]);

/** Input for setting prior-year benchmark & scope status on an engagement. */
export interface SetEngagementBenchmarkInput {
  readonly engagementId: string;
  readonly priorYearMinutes: number;
  readonly priorYearBilledCents: number;
  readonly annualAdjustmentPct?: number;
  readonly scopeStatus: ScopeStatus;
  readonly scopeChangeNote?: string;
  readonly seatId?: string | null;
}

/** Owner WIP Billing Workbench decision row for one engagement. */
export interface WipWorkbenchRow {
  readonly engagementId: string;
  readonly clientId: string;
  readonly engagementName: string;
  readonly scopeStatus: ScopeStatus;
  readonly scopeChangeNote: string;
  readonly priorYearMinutes: number | null;
  readonly priorYearBilledCents: number | null;
  readonly annualAdjustmentBps: number | null;
  readonly targetFeeCents: number | null;
  readonly actualRawSeconds: number;
  readonly actualCostCents: number;
  readonly standardWipCents: number;
  readonly heldWipCents: number;
  readonly heldEntryIds: readonly string[];
  readonly approvedAdjustmentCents: number;
  readonly proposedBilledCents: number;
  readonly realizationBps: number;
  readonly effectiveHourlyRateCents: number;
  readonly varianceVsTargetCents: number | null;
}

/** Compute exact integer target fee in cents from a prior-year benchmark. */
export function computeTargetFeeCents(benchmark: EngagementBenchmark, overrideBps?: number): number {
  const bps = overrideBps ?? benchmark.annualAdjustmentBps;
  assertCents(bps, 'annualAdjustmentBps');
  const scaled = benchmark.priorYearBilledCents * (BPS_BASE + bps) + HALF_BPS;
  return assertNonNegativeCents(Math.floor(scaled / BPS_BASE), 'targetFeeCents');
}

function parseAnnualPctToBps(pct: number | undefined): number {
  const value = pct ?? 0;
  if (!Number.isFinite(value)) fail('INVALID_INPUT', 'annualAdjustmentPct must be finite');
  const bps = Math.round(value * PCT_TO_BPS);
  if (bps < MIN_ADJ_BPS || bps > MAX_ADJ_BPS) fail('INVALID_INPUT', 'annualAdjustmentPct out of bounds');
  return bps;
}

/** Set prior-year comparison benchmark, annual % target, and scope status on an engagement. */
export function setEngagementBenchmark(
  ledger: TimeBillingLedger,
  input: SetEngagementBenchmarkInput,
): Engagement {
  const idx = ledger.engagements.findIndex((e) => e.id === input.engagementId);
  const existing = idx >= 0 ? ledger.engagements[idx] : undefined;
  if (existing === undefined) fail('NOT_FOUND', `Engagement not found: ${input.engagementId}`);
  const benchmark: EngagementBenchmark = {
    priorYearMinutes: assertNonNegativeCents(input.priorYearMinutes, 'priorYearMinutes'),
    priorYearBilledCents: assertNonNegativeCents(input.priorYearBilledCents, 'priorYearBilledCents'),
    annualAdjustmentBps: parseAnnualPctToBps(input.annualAdjustmentPct),
    scopeStatus: assertInSet(input.scopeStatus, SCOPE_STATUSES, 'scopeStatus'),
    scopeChangeNote: (input.scopeChangeNote ?? '').trim().slice(0, MAX_NOTE_LEN),
  };
  const updated: Engagement = { ...existing, benchmark };
  ledger.engagements[idx] = updated;
  appendAuditEvent(ledger, 'engagement:benchmark', input.seatId ?? null, existing.id);
  return updated;
}

function computeHourlyRateFromSeconds(amountCents: number, rawSeconds: number): number {
  if (rawSeconds <= 0) return 0;
  return Math.floor((amountCents * SECONDS_PER_HOUR + Math.floor(rawSeconds / 2)) / rawSeconds);
}

function partitionUnbilledApproved(ledger: TimeBillingLedger, engagementId: string, asOfDate?: string): {
  readonly active: readonly TimeEntry[];
  readonly held: readonly TimeEntry[];
} {
  const unbilled = ledger.timeEntries.filter(
    (t) => t.engagementId === engagementId && t.reviewState === 'approved' && t.invoiceId === null
      && (asOfDate === undefined || t.localDate <= asOfDate),
  );
  return {
    active: unbilled.filter((t) => t.wipHeld !== true),
    held: unbilled.filter((t) => t.wipHeld === true),
  };
}

/** Build the Owner WIP Billing Workbench summary row for one engagement. */
function extractBenchmarkFields(bm: EngagementBenchmark | undefined): Pick<
  WipWorkbenchRow,
  'scopeStatus' | 'scopeChangeNote' | 'priorYearMinutes' | 'priorYearBilledCents' | 'annualAdjustmentBps' | 'targetFeeCents'
> {
  if (bm === undefined) {
    return { scopeStatus: 'new_engagement', scopeChangeNote: '', priorYearMinutes: null, priorYearBilledCents: null, annualAdjustmentBps: null, targetFeeCents: null };
  }
  return {
    scopeStatus: bm.scopeStatus, scopeChangeNote: bm.scopeChangeNote, priorYearMinutes: bm.priorYearMinutes,
    priorYearBilledCents: bm.priorYearBilledCents, annualAdjustmentBps: bm.annualAdjustmentBps,
    targetFeeCents: computeTargetFeeCents(bm),
  };
}

/** Build the Owner WIP Billing Workbench summary row for one engagement. */
export function buildWipWorkbenchRow(
  ledger: TimeBillingLedger,
  engagementId: string,
  asOfDate?: string,
): WipWorkbenchRow {
  if (asOfDate !== undefined) assertIsoDate(asOfDate, 'asOfDate');
  const eng = ledger.engagements.find((e) => e.id === engagementId);
  if (eng === undefined) fail('NOT_FOUND', `Engagement not found: ${engagementId}`);
  const { active, held } = partitionUnbilledApproved(ledger, engagementId, asOfDate);
  const standardWipCents = sumCents(active.filter((t) => t.billable).map((t) => t.amountCents));
  const actualRawSeconds = active.reduce((acc, t) => acc + t.rawSeconds, 0);
  const approvedAdj = sumCents(
    ledger.wipAdjustments.filter((a) => a.engagementId === engagementId && a.status === 'approved' && a.invoiceId === null).map((a) => a.deltaCents),
  );
  const proposedBilledCents = standardWipCents + approvedAdj;
  const bmFields = extractBenchmarkFields(eng.benchmark);
  return {
    engagementId: eng.id, clientId: eng.clientId, engagementName: eng.name, ...bmFields,
    actualRawSeconds, actualCostCents: sumCents(active.map((t) => t.costCents)), standardWipCents,
    heldWipCents: sumCents(held.filter((t) => t.billable).map((t) => t.amountCents)),
    heldEntryIds: held.map((t) => t.id), approvedAdjustmentCents: approvedAdj, proposedBilledCents,
    realizationBps: computePercentBps(proposedBilledCents, standardWipCents),
    effectiveHourlyRateCents: computeHourlyRateFromSeconds(proposedBilledCents, actualRawSeconds),
    varianceVsTargetCents: bmFields.targetFeeCents !== null ? proposedBilledCents - bmFields.targetFeeCents : null,
  };
}

/** Input for owner write-up / write-down billing action on an engagement's WIP. */
export interface OwnerBillingActionInput {
  readonly engagementId: string;
  readonly date: string;
  readonly mode: 'target_amount' | 'target_minutes' | 'match_prior_year';
  readonly targetBilledCents?: number;
  readonly targetBilledMinutes?: number;
  readonly overrideAnnualPct?: number;
  readonly reason: WipAdjustmentReason;
  readonly memo: string;
}

function resolvePriorYearTarget(ledger: TimeBillingLedger, input: OwnerBillingActionInput): number {
  const eng = ledger.engagements.find((e) => e.id === input.engagementId);
  if (eng?.benchmark === undefined) fail('INVALID_INPUT', 'Engagement has no prior-year benchmark configured');
  const ovBps = input.overrideAnnualPct !== undefined ? parseAnnualPctToBps(input.overrideAnnualPct) : undefined;
  return computeTargetFeeCents(eng.benchmark, ovBps);
}

function resolveDesiredCents(ledger: TimeBillingLedger, row: WipWorkbenchRow, input: OwnerBillingActionInput): number {
  if (input.mode === 'target_amount') return assertNonNegativeCents(input.targetBilledCents ?? -1, 'targetBilledCents');
  if (input.mode === 'match_prior_year') return resolvePriorYearTarget(ledger, input);
  const mins = assertNonNegativeCents(input.targetBilledMinutes ?? -1, 'targetBilledMinutes');
  const rate = row.actualRawSeconds > 0
    ? computeHourlyRateFromSeconds(row.standardWipCents, row.actualRawSeconds)
    : ledger.settings.firmDefaultRateCents;
  return computeTimeAmountCents(mins, rate);
}

/** Apply an owner write-up/write-down without ever mutating staff rawSeconds or costCents. */
export function applyOwnerWipBillingAction(
  ledger: TimeBillingLedger,
  input: OwnerBillingActionInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): { readonly adjustment: WipAdjustment; readonly workbench: WipWorkbenchRow } {
  assertSeatPermission(context, 'wip:approve');
  const date = assertIsoDate(input.date, 'billing action date');
  const memo = assertNonEmptyText(input.memo, 'billing action memo', MAX_NOTE_LEN);
  const beforeRow = buildWipWorkbenchRow(ledger, input.engagementId, date);
  const deltaCents = resolveDesiredCents(ledger, beforeRow, input) - beforeRow.proposedBilledCents;
  if (deltaCents === 0) fail('INVALID_INPUT', 'Proposed WIP already equals target billed amount');
  const adjustment: WipAdjustment = {
    id: `wip-${randomUUID().slice(0, 8)}`, engagementId: beforeRow.engagementId, clientId: beforeRow.clientId,
    date, deltaCents, reason: input.reason, memo, status: 'approved',
    createdBySeatId: context.activeSeatId, approvedBySeatId: context.activeSeatId, invoiceId: null,
  };
  ledger.wipAdjustments.push(adjustment);
  const workbench = buildWipWorkbenchRow(ledger, input.engagementId, date);
  recordTimeAdjustment(ledger, {
    entryId: adjustment.id, action: 'owner_billing_action', reason: memo, actorSeatId: context.activeSeatId,
    before: { proposedBilledCents: beforeRow.proposedBilledCents, actualRawSeconds: beforeRow.actualRawSeconds },
    after: { proposedBilledCents: workbench.proposedBilledCents, realizationBps: workbench.realizationBps, deltaCents },
  });
  appendAuditEvent(ledger, 'workbench:billing-action', context.activeSeatId, adjustment.id);
  return { adjustment, workbench };
}
