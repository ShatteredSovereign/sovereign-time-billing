/**
 * Live timer start/stop (with IANA timezone localDate, sub-threshold noise filtering,
 * runaway overnight session caps) and billable/non-billable expense tracking.
 */
import { randomUUID } from 'node:crypto';
import {
  assertIanaTimeZone,
  assertInSet,
  assertIsoDate,
  assertIsoTimestamp,
  assertNonEmptyText,
  assertPositiveCents,
  computeElapsedRawSeconds,
  fail,
  toLocalDateInZone,
} from '../core/index.ts';
import { appendAuditEvent } from './store.ts';
import {
  addTimeEntry,
  resolveTargetEngagement,
  validateActiveCode,
  type AddTimeEntryInput,
} from './time-entry.ts';
import type {
  ActiveTimer,
  ExpenseEntry,
  IntegrityFlag,
  TimeBillingLedger,
  TimeEntry,
  WorkLocation,
} from './types.ts';

export { addTimeEntry, type AddTimeEntryInput };

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MAX_DESC_LEN = 400;
const MAX_CATEGORY_LEN = 80;
const MAX_TAG_LEN = 64;
const WORK_LOCATIONS: ReadonlySet<WorkLocation> = new Set(['office', 'field', 'shop', 'travel']);

/** Data contract for StartTimerInput. */
export interface StartTimerInput {
  readonly staffId: string;
  readonly engagementId?: string | null;
  readonly description: string;
  readonly billable?: boolean;
  readonly startedAt?: string;
  readonly timeZone?: string;
  readonly billingCodeId?: string | null;
  readonly workTargetId?: string | null;
  readonly workLocation?: WorkLocation | null;
  readonly crewTag?: string | null;
  readonly equipmentTag?: string | null;
}

function optionalTag(value: string | null | undefined, label: string): string | null {
  return value !== undefined && value !== null ? assertNonEmptyText(value, label, MAX_TAG_LEN) : null;
}

function optionalLocation(value: WorkLocation | null | undefined): WorkLocation | null {
  return value !== undefined && value !== null ? assertInSet(value, WORK_LOCATIONS, 'workLocation') : null;
}

function assertStaffCanStartTimer(ledger: TimeBillingLedger, staffId: string): void {
  if (!ledger.staff.some((s) => s.id === staffId)) fail('NOT_FOUND', `Staff member not found: ${staffId}`);
  if (ledger.activeTimers.some((t) => t.staffId === staffId)) fail('STATE_CONFLICT', `Timer already running for staff: ${staffId}`);
}

/** Start a live timer for a staff member (one active timer per staff member). */
export function startTimer(ledger: TimeBillingLedger, input: StartTimerInput): ActiveTimer {
  assertStaffCanStartTimer(ledger, input.staffId);
  const desc = assertNonEmptyText(input.description, 'timer description', MAX_DESC_LEN);
  const target = resolveTargetEngagement(ledger, input.engagementId, input.billingCodeId);
  const codeBillable = validateActiveCode(ledger, target.billingCodeId, desc);
  const startedAt = input.startedAt ?? new Date().toISOString();
  assertIsoTimestamp(startedAt, 'startedAt');
  const billable = target.isOverhead ? false : (input.billable ?? codeBillable ?? true);
  const timer: ActiveTimer = {
    staffId: input.staffId,
    engagementId: target.engagementId,
    description: desc,
    billable,
    startedAt,
    lastHeartbeatAt: startedAt,
    timeZone: assertIanaTimeZone(input.timeZone ?? ledger.settings.timeZone),
    billingCodeId: target.billingCodeId,
    workTargetId: input.workTargetId ?? null,
    workLocation: optionalLocation(input.workLocation),
    crewTag: optionalTag(input.crewTag, 'crewTag'),
    equipmentTag: optionalTag(input.equipmentTag, 'equipmentTag'),
    idleOverrideSeconds: 0,
  };
  ledger.activeTimers.push(timer);
  return timer;
}

function collectStopFlags(capped: boolean, subThreshold: boolean, idleOverrideSeconds: number): IntegrityFlag[] {
  const flags: IntegrityFlag[] = [];
  if (capped) flags.push('overnight_cap_hit');
  if (subThreshold) flags.push('sub_threshold_noise');
  if (idleOverrideSeconds > 0) flags.push('idle_overridden');
  return flags;
}

function evaluateStopBounds(ledger: TimeBillingLedger, startedAt: string, stopIso: string, idleOverrideSeconds: number): {
  readonly effectiveSeconds: number; readonly effectiveEndIso: string; readonly minutes: number;
  readonly needsReview: boolean; readonly flagReason: string | null; readonly flags: IntegrityFlag[];
  readonly subThreshold: boolean;
} {
  const rawElapsed = computeElapsedRawSeconds(startedAt, stopIso);
  const capped = rawElapsed > ledger.settings.maxSessionSeconds;
  const subThreshold = rawElapsed < ledger.settings.minCaptureSeconds;
  const effectiveSeconds = capped ? ledger.settings.maxSessionSeconds : rawElapsed;
  const effectiveEndIso = capped ? new Date(assertIsoTimestamp(startedAt, 'startedAt') + effectiveSeconds * MS_PER_SECOND).toISOString() : stopIso;
  const flagReason = capped ? 'runaway_timer_capped' : (subThreshold ? 'sub_threshold_noise' : null);
  const minutes = subThreshold ? 0 : Math.max(1, Math.round(effectiveSeconds / SECONDS_PER_MINUTE));
  return { effectiveSeconds, effectiveEndIso, minutes, needsReview: capped || subThreshold, flagReason, flags: collectStopFlags(capped, subThreshold, idleOverrideSeconds), subThreshold };
}

/** Stop an active timer with IANA localDate, sub-threshold noise filter, and runaway cap. */
export function stopTimer(
  ledger: TimeBillingLedger,
  staffId: string,
  stoppedAtIso?: string,
  seatId?: string | null,
): TimeEntry {
  const idx = ledger.activeTimers.findIndex((t) => t.staffId === staffId);
  const timer = idx >= 0 ? ledger.activeTimers[idx] : undefined;
  if (timer === undefined) fail('NOT_FOUND', `No active timer for staff: ${staffId}`);
  const stopIso = stoppedAtIso ?? new Date().toISOString();
  const b = evaluateStopBounds(ledger, timer.startedAt, stopIso, timer.idleOverrideSeconds);
  ledger.activeTimers.splice(idx, 1);
  return addTimeEntry(ledger, {
    staffId: timer.staffId,
    engagementId: timer.engagementId,
    date: toLocalDateInZone(b.effectiveEndIso, timer.timeZone),
    timeZone: timer.timeZone,
    startedAt: timer.startedAt,
    endedAt: b.effectiveEndIso,
    rawSeconds: b.effectiveSeconds,
    minutes: b.minutes,
    source: 'timer',
    reviewState: b.needsReview ? 'suggested' : 'confirmed',
    needsReview: b.needsReview,
    reviewFlagReason: b.flagReason,
    integrityFlags: b.flags,
    idleOverrideSeconds: timer.idleOverrideSeconds,
    billingCodeId: timer.billingCodeId,
    workTargetId: timer.workTargetId,
    workLocation: timer.workLocation,
    crewTag: timer.crewTag,
    equipmentTag: timer.equipmentTag,
    billable: b.subThreshold ? false : timer.billable,
    description: timer.description,
    seatId: seatId ?? null,
  });
}

/** Data contract for AddExpenseInput. */
export interface AddExpenseInput {
  readonly id?: string;
  readonly staffId: string;
  readonly engagementId: string;
  readonly date: string;
  readonly category: string;
  readonly amountCents: number;
  readonly billable?: boolean;
  readonly description: string;
  readonly seatId?: string | null;
}

/** Record a billable or non-billable engagement expense. */
export function addExpense(ledger: TimeBillingLedger, input: AddExpenseInput): ExpenseEntry {
  if (!ledger.staff.some((s) => s.id === input.staffId)) fail('NOT_FOUND', `Staff member not found: ${input.staffId}`);
  const engagement = ledger.engagements.find((e) => e.id === input.engagementId);
  if (engagement === undefined) fail('NOT_FOUND', `Engagement not found: ${input.engagementId}`);
  const entry: ExpenseEntry = {
    id: input.id ?? `exp-${randomUUID().slice(0, 8)}`,
    engagementId: engagement.id,
    clientId: engagement.clientId,
    staffId: input.staffId,
    date: assertIsoDate(input.date, 'expense date'),
    category: assertNonEmptyText(input.category, 'expense category', MAX_CATEGORY_LEN),
    amountCents: assertPositiveCents(input.amountCents, 'expense amountCents'),
    billable: input.billable ?? true,
    description: assertNonEmptyText(input.description, 'expense description', MAX_DESC_LEN),
    invoiceId: null,
  };
  ledger.expenses.push(entry);
  appendAuditEvent(ledger, 'expense:add', input.seatId ?? null, entry.id);
  return entry;
}
