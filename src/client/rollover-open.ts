/**
 * Carry-forward of open AR and unbilled WIP across YoY client-file rollover.
 * Settled invoices and billed time/expense rows stay on the prior-year file.
 */
import { deepCopySafe } from './copy.ts';
import type { ExpenseEntry, Invoice, PaymentRecord } from '../domain/types-billing.ts';
import type { TimeEntry } from '../domain/types.ts';
import type { ClientFileLinked } from './types.ts';

function remapCarriedId(
  engagementId: string | null | undefined,
  carried: ReadonlySet<string>,
  targetYear: number,
): string | null | undefined {
  if (engagementId === undefined || engagementId === null || engagementId.length === 0) return engagementId;
  if (!carried.has(engagementId)) return engagementId;
  return `${engagementId}:y${targetYear}`;
}

function withRemappedEngagement<T extends { readonly engagementId?: string | null }>(
  row: T,
  carried: ReadonlySet<string>,
  targetYear: number,
): T {
  const engagementId = remapCarriedId(row.engagementId, carried, targetYear);
  if (engagementId === undefined) return row;
  return { ...row, engagementId };
}

function isOpenReceivable(invoice: ClientFileLinked<Invoice>): boolean {
  return invoice.status === 'approved' && invoice.balanceCents > 0;
}

function isUnbilledTime(entry: ClientFileLinked<TimeEntry>): boolean {
  if (entry.invoiceId !== null) return false;
  if (!entry.billable) return false;
  return entry.reviewState !== 'written_off' && entry.reviewState !== 'dismissed';
}

function isUnbilledExpense(entry: ClientFileLinked<ExpenseEntry>): boolean {
  return entry.invoiceId === null && entry.billable;
}

/** Unpaid or partially paid approved invoices carried into the target year. */
export function carryOpenInvoices(
  invoices: readonly ClientFileLinked<Invoice>[],
  carriedEngagementIds: ReadonlySet<string>,
  targetYear: number,
): ClientFileLinked<Invoice>[] {
  return invoices.filter(isOpenReceivable).map((row) => {
    const copied = deepCopySafe(row) as ClientFileLinked<Invoice>;
    return withRemappedEngagement(copied, carriedEngagementIds, targetYear);
  });
}

/** Unbilled time entries carried into the target year. */
export function carryUnbilledTime(
  entries: readonly ClientFileLinked<TimeEntry>[],
  carriedEngagementIds: ReadonlySet<string>,
  targetYear: number,
): ClientFileLinked<TimeEntry>[] {
  return entries.filter(isUnbilledTime).map((row) => {
    const copied = deepCopySafe(row) as ClientFileLinked<TimeEntry>;
    return withRemappedEngagement(copied, carriedEngagementIds, targetYear);
  });
}

/** Unbilled expense entries carried into the target year. */
export function carryUnbilledExpenses(
  entries: readonly ClientFileLinked<ExpenseEntry>[],
  carriedEngagementIds: ReadonlySet<string>,
  targetYear: number,
): ClientFileLinked<ExpenseEntry>[] {
  return entries.filter(isUnbilledExpense).map((row) => {
    const copied = deepCopySafe(row) as ClientFileLinked<ExpenseEntry>;
    return withRemappedEngagement(copied, carriedEngagementIds, targetYear);
  });
}

/** Payments applied to carried open invoices, preserving partial-payment history. */
export function carryOpenPayments(
  payments: readonly ClientFileLinked<PaymentRecord>[],
  openInvoiceIds: ReadonlySet<string>,
): ClientFileLinked<PaymentRecord>[] {
  return payments
    .filter((row) => openInvoiceIds.has(row.invoiceId))
    .map((row) => deepCopySafe(row) as ClientFileLinked<PaymentRecord>);
}
