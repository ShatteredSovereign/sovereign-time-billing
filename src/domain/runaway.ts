/**
 * Runaway/flagged session resolution (keep | trim | reassign | discard).
 */
import {
  assertInSet,
  assertIsoTimestamp,
  assertNonEmptyText,
  assertNonNegativeCents,
  computeSecondsAmountCents,
  computeTimeAmountCents,
  fail,
} from '../core/index.ts';
import { resolveRateForWork } from './rates.ts';
import { appendAuditEvent } from './store.ts';
import { resolveTargetEngagement } from './time-entry-helpers.ts';
import { recordTimeAdjustment } from './timeline.ts';
import type { RunawayResolutionAction, TimeBillingLedger, TimeEntry } from './types.ts';

const SECONDS_PER_MINUTE = 60;
const MS_PER_SECOND = 1000;
const MAX_REASON_LEN = 300;
const RUNAWAY_ACTIONS: ReadonlySet<RunawayResolutionAction> = new Set(['keep', 'trim', 'reassign', 'discard']);

/** Data contract for ResolveRunawayInput. */
export interface ResolveRunawayInput {
  readonly entryId: string;
  readonly action: RunawayResolutionAction;
  readonly trimMinutes?: number;
  readonly targetEngagementId?: string | null;
  readonly reason: string;
  readonly seatId?: string | null;
}

function applyRunawayTrim(base: TimeEntry, trimMinutes: number | undefined): TimeEntry {
  if (trimMinutes === undefined) fail('INVALID_INPUT', 'trimMinutes is required for trim action');
  const mins = assertNonNegativeCents(trimMinutes, 'trimMinutes');
  const rawSeconds = mins * SECONDS_PER_MINUTE;
  const endedAt = base.startedAt !== null
    ? new Date(assertIsoTimestamp(base.startedAt, 'startedAt') + rawSeconds * MS_PER_SECOND).toISOString()
    : base.endedAt;
  return {
    ...base, endedAt, rawSeconds, minutes: mins, billedMinutes: base.billable ? mins : 0,
    amountCents: base.billable ? computeTimeAmountCents(mins, base.rateCentsPerHour) : 0,
    costCents: computeSecondsAmountCents(rawSeconds, base.costRateCentsPerHour),
  };
}

function applyRunawayReassign(ledger: TimeBillingLedger, base: TimeEntry, targetEngId: string | null | undefined): TimeEntry {
  const target = resolveTargetEngagement(ledger, targetEngId, base.billingCodeId);
  const eng = ledger.engagements.find((e) => e.id === target.engagementId);
  if (eng === undefined) fail('NOT_FOUND', `Engagement not found: ${target.engagementId}`);
  const billable = !target.isOverhead && base.billable;
  const rateCents = resolveRateForWork(ledger, {
    staffId: base.staffId, engagementId: eng.id, asOfDate: base.localDate, billingCodeId: target.billingCodeId,
  });
  const billedMins = billable ? base.minutes : 0;
  return {
    ...base, engagementId: eng.id, clientId: eng.clientId, billingCodeId: target.billingCodeId,
    billable, rateCentsPerHour: rateCents, billedMinutes: billedMins,
    amountCents: billable ? computeTimeAmountCents(billedMins, rateCents) : 0,
  };
}

function dispatchRunawayAction(ledger: TimeBillingLedger, cleared: TimeEntry, action: RunawayResolutionAction, input: ResolveRunawayInput): TimeEntry {
  if (action === 'discard') return { ...cleared, reviewState: 'dismissed', billedMinutes: 0, amountCents: 0 };
  if (action === 'trim') return applyRunawayTrim(cleared, input.trimMinutes);
  if (action === 'reassign') return applyRunawayReassign(ledger, cleared, input.targetEngagementId);
  return cleared;
}

/** Resolve a flagged/runaway time entry via keep, trim, reassign, or discard. */
export function resolveRunawayEntry(ledger: TimeBillingLedger, input: ResolveRunawayInput): TimeEntry {
  const idx = ledger.timeEntries.findIndex((e) => e.id === input.entryId);
  const entry = idx >= 0 ? ledger.timeEntries[idx] : undefined;
  if (entry === undefined) fail('NOT_FOUND', `Time entry not found: ${input.entryId}`);
  if (entry.invoiceId !== null || entry.reviewState === 'billed') {
    fail('STATE_CONFLICT', `Cannot modify billed time entry: ${input.entryId}`);
  }
  const action = assertInSet(input.action, RUNAWAY_ACTIONS, 'runaway resolution action');
  const reason = assertNonEmptyText(input.reason, 'resolution reason', MAX_REASON_LEN);
  const cleared: TimeEntry = { ...entry, needsReview: false, reviewFlagReason: null, reviewState: 'confirmed' };
  const updated = dispatchRunawayAction(ledger, cleared, action, input);
  ledger.timeEntries[idx] = updated;
  recordTimeAdjustment(ledger, {
    entryId: entry.id, action: 'runaway_resolve', reason, actorSeatId: input.seatId ?? null,
    before: { rawSeconds: entry.rawSeconds, reviewState: entry.reviewState, engagementId: entry.engagementId },
    after: { action, rawSeconds: updated.rawSeconds, reviewState: updated.reviewState, engagementId: updated.engagementId },
  });
  appendAuditEvent(ledger, `time:resolve-${action}`, input.seatId ?? null, entry.id);
  return updated;
}
