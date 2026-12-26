/**
 * Retrospective Carve-Out & Reassign ([A before] [B interruption] [A after]),
 * non-destructive billed-time adjustments (preserving exact rawSeconds),
 * review state transitions, and runaway session resolution.
 */
import { randomUUID } from 'node:crypto';
import {
  assertIsoTimestamp,
  assertNonEmptyText,
  assertNonNegativeCents,
  computeTimeAmountCents,
  fail,
} from '../core/index.ts';
import { assertSeatPermission, type SuiteContextState } from '../module-contract/index.ts';
import { resolveRateForWork } from './rates.ts';
import { appendAuditEvent } from './store.ts';
import { resolveTargetEngagement, validateActiveCode } from './time-entry.ts';
import { buildIntervalSlice, recordTimeAdjustment } from './timeline.ts';
import type {
  IntegrityFlag,
  TimeBillingLedger,
  TimeEntry,
  TimeReviewState,
} from './types.ts';

const MAX_REASON_LEN = 300;
const ALLOWED_TRANSITIONS: ReadonlyMap<TimeReviewState, ReadonlySet<TimeReviewState>> = new Map([
  ['suggested', new Set<TimeReviewState>(['confirmed', 'dismissed'])],
  ['confirmed', new Set<TimeReviewState>(['approved', 'dismissed', 'written_off'])],
  ['approved', new Set<TimeReviewState>(['written_off'])],
]);

/** Data contract for CarveOutInput. */
export interface CarveOutInput {
  readonly entryId: string;
  readonly cutStartIso: string;
  readonly cutEndIso: string;
  readonly targetEngagementId?: string | null;
  readonly targetBillingCodeId?: string | null;
  readonly description: string;
  readonly reason: string;
  readonly billable?: boolean;
  readonly seatId?: string | null;
}

/** Result of carving an interruption out of an existing time block. */
export interface CarveOutResult {
  readonly before: TimeEntry | null;
  readonly carved: TimeEntry;
  readonly after: TimeEntry | null;
}

function findMutableEntry(ledger: TimeBillingLedger, entryId: string): { readonly idx: number; readonly entry: TimeEntry } {
  const idx = ledger.timeEntries.findIndex((e) => e.id === entryId);
  const entry = idx >= 0 ? ledger.timeEntries[idx] : undefined;
  if (entry === undefined) fail('NOT_FOUND', `Time entry not found: ${entryId}`);
  if (entry.invoiceId !== null || entry.reviewState === 'billed') {
    fail('STATE_CONFLICT', `Cannot modify billed time entry: ${entryId}`);
  }
  return { idx, entry };
}

function parseCarveBounds(entry: TimeEntry, input: CarveOutInput): {
  readonly origStart: number; readonly origEnd: number; readonly cutStart: number; readonly cutEnd: number;
} {
  if (entry.startedAt === null || entry.endedAt === null) {
    fail('INVALID_INPUT', 'Carve-out requires an interval entry with startedAt and endedAt');
  }
  const origStart = assertIsoTimestamp(entry.startedAt, 'startedAt');
  const origEnd = assertIsoTimestamp(entry.endedAt, 'endedAt');
  const cutStart = assertIsoTimestamp(input.cutStartIso, 'cutStartIso');
  const cutEnd = assertIsoTimestamp(input.cutEndIso, 'cutEndIso');
  if (cutEnd <= cutStart || cutStart < origStart || cutEnd > origEnd) {
    fail('INVALID_INPUT', 'Carve-out window must lie inside [startedAt, endedAt] with cutEnd > cutStart');
  }
  return { origStart, origEnd, cutStart, cutEnd };
}

function buildCarvedBase(ledger: TimeBillingLedger, entry: TimeEntry, input: CarveOutInput): TimeEntry {
  const desc = assertNonEmptyText(input.description, 'carve-out description', MAX_REASON_LEN);
  const target = resolveTargetEngagement(ledger, input.targetEngagementId, input.targetBillingCodeId);
  const codeBillable = validateActiveCode(ledger, target.billingCodeId, desc);
  const eng = ledger.engagements.find((e) => e.id === target.engagementId);
  if (eng === undefined) fail('NOT_FOUND', `Engagement not found: ${target.engagementId}`);
  const billable = target.isOverhead ? false : (input.billable ?? codeBillable ?? true);
  const rateCents = resolveRateForWork(ledger, {
    staffId: entry.staffId, engagementId: eng.id, asOfDate: entry.localDate, billingCodeId: target.billingCodeId,
  });
  return {
    ...entry, engagementId: eng.id, clientId: eng.clientId, billingCodeId: target.billingCodeId,
    billable, rateCentsPerHour: rateCents, description: desc,
    reviewState: entry.reviewState === 'suggested' ? 'confirmed' : entry.reviewState,
  };
}

/** Carve an interruption [cutStart, cutEnd] out of an existing block into [before, carved, after]. */
export function carveOutTimeEntry(ledger: TimeBillingLedger, input: CarveOutInput): CarveOutResult {
  const { idx, entry } = findMutableEntry(ledger, input.entryId);
  const b = parseCarveBounds(entry, input);
  const reason = assertNonEmptyText(input.reason, 'carve-out reason', MAX_REASON_LEN);
  const carvedBase = buildCarvedBase(ledger, entry, input);
  const carved = buildIntervalSlice(carvedBase, b.cutStart, b.cutEnd, `te-${randomUUID().slice(0, 8)}`);
  const before = b.cutStart > b.origStart ? buildIntervalSlice(entry, b.origStart, b.cutStart) : null;
  const after = b.cutEnd < b.origEnd ? buildIntervalSlice(entry, b.cutEnd, b.origEnd, `te-${randomUUID().slice(0, 8)}`) : null;
  ledger.timeEntries.splice(idx, 1, ...[before, carved, after].filter((x): x is TimeEntry => x !== null));
  recordTimeAdjustment(ledger, {
    entryId: entry.id, action: 'carve_out', reason, actorSeatId: input.seatId ?? null,
    before: { engagementId: entry.engagementId, rawSeconds: entry.rawSeconds },
    after: { beforeId: before ? before.id : null, carvedId: carved.id, afterId: after ? after.id : null, carvedSeconds: carved.rawSeconds },
  });
  appendAuditEvent(ledger, 'time:carve-out', input.seatId ?? null, carved.id);
  return { before, carved, after };
}

/** Data contract for AdjustBilledTimeInput. */
export interface AdjustBilledTimeInput {
  readonly entryId: string;
  readonly billedMinutes: number;
  readonly reason: string;
  readonly seatId?: string | null;
}

/** Write up or write down billedMinutes without ever mutating rawSeconds or costCents. */
export function adjustBilledTime(ledger: TimeBillingLedger, input: AdjustBilledTimeInput): TimeEntry {
  const { idx, entry } = findMutableEntry(ledger, input.entryId);
  const newBilled = assertNonNegativeCents(input.billedMinutes, 'billedMinutes');
  const reason = assertNonEmptyText(input.reason, 'adjustment reason', MAX_REASON_LEN);
  const deltaMins = Math.abs(newBilled - entry.minutes);
  const flags: IntegrityFlag[] = [...entry.integrityFlags];
  if (deltaMins >= ledger.settings.largeAdjustmentThresholdMinutes && !flags.includes('large_manual_adjustment')) {
    flags.push('large_manual_adjustment');
  }
  const updated: TimeEntry = {
    ...entry, billedMinutes: newBilled, integrityFlags: flags,
    amountCents: entry.billable ? computeTimeAmountCents(newBilled, entry.rateCentsPerHour) : 0,
  };
  ledger.timeEntries[idx] = updated;
  recordTimeAdjustment(ledger, {
    entryId: entry.id, action: 'write_adjustment', reason, actorSeatId: input.seatId ?? null,
    before: { billedMinutes: entry.billedMinutes, amountCents: entry.amountCents, rawSeconds: entry.rawSeconds },
    after: { billedMinutes: updated.billedMinutes, amountCents: updated.amountCents, rawSeconds: updated.rawSeconds },
  });
  appendAuditEvent(ledger, 'time:adjust-billed', input.seatId ?? null, entry.id);
  return updated;
}

/** Transition a time entry through review states (suggested -> confirmed -> approved / dismissed). */
export function transitionTimeReviewState(
  ledger: TimeBillingLedger,
  entryId: string,
  nextState: TimeReviewState,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): TimeEntry {
  const { idx, entry } = findMutableEntry(ledger, entryId);
  const allowed = ALLOWED_TRANSITIONS.get(entry.reviewState);
  if (allowed === undefined || !allowed.has(nextState)) {
    fail('STATE_CONFLICT', `Invalid review transition: ${entry.reviewState} -> ${nextState}`);
  }
  if (nextState === 'approved') {
    assertSeatPermission(context, 'wip:approve');
    if (entry.needsReview) fail('STATE_CONFLICT', `Entry ${entryId} still needs review before approval`);
  }
  const updated: TimeEntry = { ...entry, reviewState: nextState };
  ledger.timeEntries[idx] = updated;
  recordTimeAdjustment(ledger, {
    entryId: entry.id, action: 'review_transition', reason: `Transitioned to ${nextState}`,
    actorSeatId: context.activeSeatId, before: { reviewState: entry.reviewState }, after: { reviewState: nextState },
  });
  appendAuditEvent(ledger, `time:${nextState}`, context.activeSeatId, entry.id);
  return updated;
}

export { resolveRunawayEntry, type ResolveRunawayInput } from './runaway.ts';
