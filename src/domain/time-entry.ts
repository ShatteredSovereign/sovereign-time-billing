/**
 * Manual/timer/passive time entry creation, overhead fallback, and billing code validation.
 */
import { randomUUID } from 'node:crypto';
import {
  assertInSet,
  assertNonEmptyText,
  computeSecondsAmountCents,
  computeTimeAmountCents,
  fail,
} from '../core/index.ts';
import { isPendingChangeOrder, resolveEntryTiming, resolveTargetEngagement, validateActiveCode, type EntryTiming, type ResolvedWorkTarget } from './time-entry-helpers.ts';
export { resolveTargetEngagement, validateActiveCode };
import { resolveRateForWork } from './rates.ts';
import { appendAuditEvent } from './store.ts';
import { enforceTimelineInsert } from './timeline.ts';
import type {
  IntegrityFlag,
  StaffMember,
  TimeBillingLedger,
  TimeEntry,
  TimeEntrySource,
  TimeReviewState,
  WorkLocation,
} from './types.ts';

const MAX_DESC_LEN = 400;
const SOURCES: ReadonlySet<TimeEntrySource> = new Set(['manual', 'timer', 'passive']);
const REVIEW_STATES: ReadonlySet<TimeReviewState> = new Set([
  'suggested', 'confirmed', 'approved', 'billed', 'written_off', 'dismissed',
]);

/** Data contract for AddTimeEntryInput. */
export interface AddTimeEntryInput {
  readonly id?: string;
  readonly staffId: string;
  readonly engagementId?: string | null;
  readonly date?: string;
  readonly timeZone?: string;
  readonly startedAt?: string | null;
  readonly endedAt?: string | null;
  readonly rawSeconds?: number;
  readonly minutes?: number;
  readonly source?: TimeEntrySource;
  readonly reviewState?: TimeReviewState;
  readonly needsReview?: boolean;
  readonly reviewFlagReason?: string | null;
  readonly integrityFlags?: readonly IntegrityFlag[];
  readonly idleOverrideSeconds?: number;
  readonly billingCodeId?: string | null;
  readonly workTargetId?: string | null;
  readonly workLocation?: WorkLocation | null;
  readonly crewTag?: string | null;
  readonly equipmentTag?: string | null;
  readonly billable?: boolean;
  readonly description: string;
  readonly seatId?: string | null;
}

function defaultReviewForSource(source: TimeEntrySource): TimeReviewState {
  if (source === 'passive') return 'suggested';
  return source === 'timer' ? 'confirmed' : 'approved';
}

function buildEntryTags(input: AddTimeEntryInput): Pick<TimeEntry, 'workTargetId' | 'workLocation' | 'crewTag' | 'equipmentTag'> {
  return {
    workTargetId: input.workTargetId ?? null,
    workLocation: input.workLocation ?? null,
    crewTag: input.crewTag ?? null,
    equipmentTag: input.equipmentTag ?? null,
  };
}

function buildEntryMeta(input: AddTimeEntryInput, pendingCo: boolean): Pick<
  TimeEntry,
  'startedAt' | 'endedAt' | 'needsReview' | 'reviewFlagReason' | 'integrityFlags' | 'idleOverrideSeconds' | 'workTargetId' | 'workLocation' | 'crewTag' | 'equipmentTag'
> {
  const defaultFlag = pendingCo ? 'pending_change_order' : null;
  return {
    ...buildEntryTags(input),
    startedAt: input.startedAt ?? null, endedAt: input.endedAt ?? null,
    needsReview: input.needsReview ?? pendingCo, reviewFlagReason: input.reviewFlagReason ?? defaultFlag,
    integrityFlags: input.integrityFlags ?? [], idleOverrideSeconds: input.idleOverrideSeconds ?? 0,
  };
}

function buildTimeEntryRecord(
  input: AddTimeEntryInput,
  ctx: {
    readonly staff: StaffMember; readonly clientId: string; readonly target: ResolvedWorkTarget;
    readonly timing: EntryTiming; readonly source: TimeEntrySource; readonly billable: boolean;
    readonly rateCents: number; readonly pendingCo: boolean; readonly desc: string;
  },
): TimeEntry {
  const billedMinutes = ctx.billable ? ctx.timing.minutes : 0;
  const reviewState = assertInSet(input.reviewState ?? defaultReviewForSource(ctx.source), REVIEW_STATES, 'reviewState');
  return {
    ...buildEntryMeta(input, ctx.pendingCo),
    id: input.id ?? `te-${randomUUID().slice(0, 8)}`, engagementId: ctx.target.engagementId,
    clientId: ctx.clientId, staffId: ctx.staff.id, date: ctx.timing.localDate, localDate: ctx.timing.localDate,
    timeZone: ctx.timing.timeZone, rawSeconds: ctx.timing.rawSeconds, minutes: ctx.timing.minutes,
    billedMinutes, source: ctx.source, reviewState, billingCodeId: ctx.target.billingCodeId,
    rateCentsPerHour: ctx.rateCents, costRateCentsPerHour: ctx.staff.costRateCents,
    amountCents: ctx.billable ? computeTimeAmountCents(billedMinutes, ctx.rateCents) : 0,
    costCents: computeSecondsAmountCents(ctx.timing.rawSeconds, ctx.staff.costRateCents),
    billable: ctx.billable, description: ctx.desc, invoiceId: null, wipHeld: false,
  };
}

function resolveBillableFlag(isOverhead: boolean, pendingCo: boolean, inputBillable: boolean | undefined, codeBillable: boolean | null): boolean {
  if (isOverhead || pendingCo) return false;
  return inputBillable ?? codeBillable ?? true;
}

/** Record a manual, timer, or passive time entry with timeline, overhead fallback, and rate lock. */
export function addTimeEntry(ledger: TimeBillingLedger, input: AddTimeEntryInput): TimeEntry {
  const staff = ledger.staff.find((s) => s.id === input.staffId);
  if (staff === undefined) fail('NOT_FOUND', `Staff member not found: ${input.staffId}`);
  const desc = assertNonEmptyText(input.description, 'time description', MAX_DESC_LEN);
  const source = assertInSet(input.source ?? 'manual', SOURCES, 'time source');
  if (source === 'passive' && input.reviewState === 'approved') {
    fail('INVALID_INPUT', 'Passive time entries must enter as suggested and cannot bypass review');
  }
  const target = resolveTargetEngagement(ledger, input.engagementId, input.billingCodeId);
  const codeBillable = validateActiveCode(ledger, target.billingCodeId, desc);
  const engagement = ledger.engagements.find((e) => e.id === target.engagementId);
  if (engagement === undefined) fail('NOT_FOUND', `Engagement not found: ${target.engagementId}`);
  const timing = resolveEntryTiming(ledger, input);
  const pendingCo = isPendingChangeOrder(ledger, input.workTargetId);
  const billable = resolveBillableFlag(target.isOverhead, pendingCo, input.billable, codeBillable);
  const rateCents = resolveRateForWork(ledger, {
    staffId: staff.id, engagementId: engagement.id, asOfDate: timing.localDate, billingCodeId: target.billingCodeId,
  });
  const entry = buildTimeEntryRecord(input, {
    staff, clientId: engagement.clientId, target, timing, source, billable, rateCents, pendingCo, desc,
  });
  return commitTimeSlices(ledger, entry, input.seatId ?? null);
}

function commitTimeSlices(ledger: TimeBillingLedger, entry: TimeEntry, seatId: string | null): TimeEntry {
  const inserted = enforceTimelineInsert(ledger, entry, seatId);
  for (const slice of inserted) {
    ledger.timeEntries.push(slice);
    appendAuditEvent(ledger, 'time:add', seatId, slice.id);
  }
  return inserted[0] ?? entry;
}
