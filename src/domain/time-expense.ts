/**
 * Timer, manual time entry, and billable/non-billable expense tracking.
 */
import { randomUUID } from 'node:crypto';
import {
  assertIsoDate,
  assertNonEmptyText,
  assertPositiveCents,
  assertPositiveInt,
  computeTimeAmountCents,
  fail,
} from '../core/index.ts';
import { resolveBillingRateCents } from './rates.ts';
import { appendAuditEvent } from './store.ts';
import type { ActiveTimer, ExpenseEntry, TimeBillingLedger, TimeEntry } from './types.ts';

const MS_PER_MINUTE = 60_000;
const MAX_MINUTES_PER_DAY = 1440;
const MAX_DESC_LEN = 400;
const MAX_CATEGORY_LEN = 80;

/** Data contract for StartTimerInput. */
export interface StartTimerInput {
  readonly staffId: string;
  readonly engagementId: string;
  readonly description: string;
  readonly billable?: boolean;
  readonly startedAt?: string;
}

/** Start a live timer for a staff member (one active timer per staff member). */
export function startTimer(ledger: TimeBillingLedger, input: StartTimerInput): ActiveTimer {
  if (!ledger.staff.some((s) => s.id === input.staffId)) {
    fail('NOT_FOUND', `Staff member not found: ${input.staffId}`);
  }
  if (!ledger.engagements.some((e) => e.id === input.engagementId)) {
    fail('NOT_FOUND', `Engagement not found: ${input.engagementId}`);
  }
  if (ledger.activeTimers.some((t) => t.staffId === input.staffId)) {
    fail('STATE_CONFLICT', `Timer already running for staff: ${input.staffId}`);
  }
  const timer: ActiveTimer = {
    staffId: input.staffId,
    engagementId: input.engagementId,
    description: assertNonEmptyText(input.description, 'timer description', MAX_DESC_LEN),
    billable: input.billable ?? true,
    startedAt: input.startedAt ?? new Date().toISOString(),
  };
  ledger.activeTimers.push(timer);
  return timer;
}

/** Stop an active timer and convert elapsed time (min 1 minute) into a TimeEntry. */
export function stopTimer(
  ledger: TimeBillingLedger,
  staffId: string,
  stoppedAtIso?: string,
  seatId?: string | null,
): TimeEntry {
  const idx = ledger.activeTimers.findIndex((t) => t.staffId === staffId);
  if (idx < 0) {
    fail('NOT_FOUND', `No active timer for staff: ${staffId}`);
  }
  const timer = ledger.activeTimers[idx];
  if (timer === undefined) {
    fail('NOT_FOUND', `No active timer for staff: ${staffId}`);
  }
  const endMs = Date.parse(stoppedAtIso ?? new Date().toISOString());
  const startMs = Date.parse(timer.startedAt);
  if (!Number.isFinite(endMs) || !Number.isFinite(startMs) || endMs < startMs) {
    fail('INVALID_INPUT', 'Timer stop timestamp must be >= start timestamp');
  }
  const minutes = Math.max(1, Math.round((endMs - startMs) / MS_PER_MINUTE));
  const date = new Date(endMs).toISOString().slice(0, 10);
  ledger.activeTimers.splice(idx, 1);
  return addTimeEntry(ledger, {
    staffId: timer.staffId,
    engagementId: timer.engagementId,
    date,
    minutes,
    billable: timer.billable,
    description: timer.description,
    seatId: seatId ?? null,
  });
}

/** Data contract for AddTimeEntryInput. */
export interface AddTimeEntryInput {
  readonly id?: string;
  readonly staffId: string;
  readonly engagementId: string;
  readonly date: string;
  readonly minutes: number;
  readonly billable?: boolean;
  readonly description: string;
  readonly seatId?: string | null;
}

/** Record a manual or timer-generated time entry with resolved billing & cost rates. */
export function addTimeEntry(ledger: TimeBillingLedger, input: AddTimeEntryInput): TimeEntry {
  const staff = ledger.staff.find((s) => s.id === input.staffId);
  if (staff === undefined) fail('NOT_FOUND', `Staff member not found: ${input.staffId}`);
  const engagement = ledger.engagements.find((e) => e.id === input.engagementId);
  if (engagement === undefined) fail('NOT_FOUND', `Engagement not found: ${input.engagementId}`);

  const date = assertIsoDate(input.date, 'time entry date');
  const minutes = assertPositiveInt(input.minutes, 'minutes', MAX_MINUTES_PER_DAY);
  const billable = input.billable ?? true;
  const rateCents = resolveBillingRateCents(ledger, staff.id, engagement.id, date);
  const amountCents = billable ? computeTimeAmountCents(minutes, rateCents) : 0;
  const costCents = computeTimeAmountCents(minutes, staff.costRateCents);

  const entry: TimeEntry = {
    id: input.id ?? `te-${randomUUID().slice(0, 8)}`,
    engagementId: engagement.id,
    clientId: engagement.clientId,
    staffId: staff.id,
    date,
    minutes,
    rateCentsPerHour: rateCents,
    costRateCentsPerHour: staff.costRateCents,
    amountCents,
    costCents,
    billable,
    description: assertNonEmptyText(input.description, 'time description', MAX_DESC_LEN),
    invoiceId: null,
  };
  ledger.timeEntries.push(entry);
  appendAuditEvent(ledger, 'time:add', input.seatId ?? null, entry.id);
  return entry;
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
  if (!ledger.staff.some((s) => s.id === input.staffId)) {
    fail('NOT_FOUND', `Staff member not found: ${input.staffId}`);
  }
  const engagement = ledger.engagements.find((e) => e.id === input.engagementId);
  if (engagement === undefined) {
    fail('NOT_FOUND', `Engagement not found: ${input.engagementId}`);
  }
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
