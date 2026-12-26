/**
 * Recurring monthly/quarterly fixed-fee retainers and subscriptions (integer cents).
 */
import {
  assertInSet,
  assertIsoDate,
  assertPositiveCents,
  assertSafeId,
  fail,
} from '../core/index.ts';
import { assertSeatPermission, type SuiteContextState } from '../module-contract/index.ts';
import { pushPracticeInvoice } from './invoice-practice.ts';
import { advanceCadenceDate } from './practice-dates.ts';
import { appendAuditEvent } from './store.ts';
import type { Invoice, InvoiceLine, TimeBillingLedger } from './types.ts';
import type { RecurringCadence, RecurringFeeKind, RecurringFeeSchedule, RecurringFeeStatus } from './types-practice.ts';

const KINDS: ReadonlySet<RecurringFeeKind> = new Set(['retainer', 'subscription']);
const CADENCES: ReadonlySet<RecurringCadence> = new Set(['monthly', 'quarterly']);
const STATUSES: ReadonlySet<RecurringFeeStatus> = new Set(['active', 'paused', 'cancelled']);
const MAX_CATCHUP_PERIODS = 36;

/** Input for adding a recurring retainer or subscription. */
export interface AddRecurringFeeInput {
  readonly id: string;
  readonly clientId: string;
  readonly engagementId: string;
  readonly kind: RecurringFeeKind;
  readonly cadence: RecurringCadence;
  readonly amountCents: number;
  readonly startDate: string;
}

function requireEngagementClient(ledger: TimeBillingLedger, engagementId: string, clientId: string): void {
  const engagement = ledger.engagements.find((e) => e.id === engagementId);
  if (engagement === undefined) fail('NOT_FOUND', `Engagement not found: ${engagementId}`);
  if (engagement.clientId !== clientId) {
    fail('INVALID_INPUT', `Engagement ${engagementId} does not belong to client ${clientId}`);
  }
}

/** Register a recurring monthly or quarterly fixed-fee retainer or subscription. */
export function addRecurringFee(ledger: TimeBillingLedger, input: AddRecurringFeeInput): RecurringFeeSchedule {
  const id = assertSafeId(input.id, 'recurring fee id');
  if (ledger.recurringFees.some((r) => r.id === id)) fail('STATE_CONFLICT', `Recurring fee already exists: ${id}`);
  const clientId = assertSafeId(input.clientId, 'client id');
  const engagementId = assertSafeId(input.engagementId, 'engagement id');
  requireEngagementClient(ledger, engagementId, clientId);
  const startDate = assertIsoDate(input.startDate, 'startDate');
  const schedule: RecurringFeeSchedule = {
    id, clientId, engagementId,
    kind: assertInSet(input.kind, KINDS, 'recurring fee kind'),
    cadence: assertInSet(input.cadence, CADENCES, 'recurring cadence'),
    amountCents: assertPositiveCents(input.amountCents, 'amountCents'),
    startDate, nextBillDate: startDate, status: 'active', lastBilledInvoiceId: null,
  };
  ledger.recurringFees.push(schedule);
  appendAuditEvent(ledger, 'recurring:add', null, id);
  return schedule;
}

/** Pause, resume, or cancel a recurring fee schedule. */
export function setRecurringFeeStatus(
  ledger: TimeBillingLedger,
  scheduleId: string,
  status: RecurringFeeStatus,
): RecurringFeeSchedule {
  const idx = ledger.recurringFees.findIndex((r) => r.id === scheduleId);
  const existing = idx >= 0 ? ledger.recurringFees[idx] : undefined;
  if (existing === undefined) fail('NOT_FOUND', `Recurring fee not found: ${scheduleId}`);
  const next = assertInSet(status, STATUSES, 'recurring fee status');
  if (existing.status === 'cancelled') fail('STATE_CONFLICT', `Recurring fee ${scheduleId} is cancelled`);
  const updated: RecurringFeeSchedule = { ...existing, status: next };
  ledger.recurringFees[idx] = updated;
  appendAuditEvent(ledger, `recurring:${next}`, null, scheduleId);
  return updated;
}

function feeLine(schedule: RecurringFeeSchedule): InvoiceLine {
  const label = schedule.kind === 'retainer' ? 'Retainer' : 'Subscription';
  return {
    kind: schedule.kind,
    sourceId: `${schedule.id}:${schedule.nextBillDate}`,
    description: `${label} (${schedule.cadence}) due ${schedule.nextBillDate}`,
    amountCents: schedule.amountCents,
  };
}

interface BillPeriodInput {
  readonly idx: number;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly seatId: string | null;
}

function billOnePeriod(ledger: TimeBillingLedger, input: BillPeriodInput): Invoice {
  const schedule = ledger.recurringFees[input.idx];
  if (schedule === undefined) fail('NOT_FOUND', 'Recurring fee index missing');
  const invoice = pushPracticeInvoice(ledger, {
    clientId: schedule.clientId, engagementId: schedule.engagementId,
    issueDate: input.issueDate, dueDate: input.dueDate, lines: [feeLine(schedule)],
    purpose: 'operating', createdBySeatId: input.seatId,
  });
  ledger.recurringFees[input.idx] = {
    ...schedule,
    nextBillDate: advanceCadenceDate(schedule.nextBillDate, schedule.cadence),
    lastBilledInvoiceId: invoice.id,
  };
  return invoice;
}

function billScheduleCatchup(ledger: TimeBillingLedger, input: BillPeriodInput & { readonly asOfDate: string }): Invoice[] {
  const created: Invoice[] = [];
  for (let n = 0; n < MAX_CATCHUP_PERIODS; n += 1) {
    const schedule = ledger.recurringFees[input.idx];
    if (schedule === undefined || schedule.status !== 'active' || schedule.nextBillDate > input.asOfDate) break;
    created.push(billOnePeriod(ledger, input));
  }
  return created;
}

/** Generate draft invoices for every active recurring fee due on or before asOfDate. */
export function billDueRecurringFees(
  ledger: TimeBillingLedger,
  asOfDate: string,
  dueDate: string,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): readonly Invoice[] {
  assertSeatPermission(context, 'invoice:create');
  const asOf = assertIsoDate(asOfDate, 'asOfDate');
  const due = assertIsoDate(dueDate, 'dueDate');
  const created: Invoice[] = [];
  for (let i = 0; i < ledger.recurringFees.length; i += 1) {
    created.push(...billScheduleCatchup(ledger, { idx: i, issueDate: asOf, dueDate: due, seatId: context.activeSeatId, asOfDate: asOf }));
  }
  if (created.length > 0) appendAuditEvent(ledger, 'recurring:bill', context.activeSeatId, asOf);
  return created;
}
