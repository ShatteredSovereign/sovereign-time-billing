/**
 * Commercial client discount calculation (percent or flat cents), kept strictly separate
 * from internal WIP efficiency write-downs (FM-023, FM-026).
 */
import { randomUUID } from 'node:crypto';
import { assertInSet, assertPositiveCents, fail } from '../core/index.ts';
import type { InvoiceDiscount, InvoiceDiscountReason, InvoiceLine, TimeBillingLedger, TimeEntry } from './types.ts';

const DISCOUNT_REASONS: ReadonlySet<InvoiceDiscountReason> = new Set([
  'nonprofit', 'legacy_client', 'courtesy', 'bundle', 'custom',
]);
const BPS_SCALE = 10_000;
const HALF_BPS = 5000;
const PCT_TO_BPS = 100;
const MAX_PERCENT = 100;

/** Compute commercial discount amount in exact integer cents. */
export function computeDiscountCents(subtotalCents: number, discount: InvoiceDiscount | undefined): number {
  if (discount === undefined) return 0;
  assertInSet(discount.reason, DISCOUNT_REASONS, 'discount reason');
  if (discount.kind === 'flat_cents') {
    const flat = assertPositiveCents(discount.value, 'discount value');
    if (flat >= subtotalCents) fail('INVALID_INPUT', 'Flat discount must be strictly less than subtotalCents');
    return flat;
  }
  if (!Number.isFinite(discount.value) || discount.value <= 0 || discount.value >= MAX_PERCENT) {
    fail('INVALID_INPUT', 'Percent discount must be strictly between 0 and 100');
  }
  const bps = Math.round(discount.value * PCT_TO_BPS);
  return Math.floor((subtotalCents * bps + HALF_BPS) / BPS_SCALE);
}

/** Build the separate negative InvoiceLine for an explicit commercial client discount. */
export function appendDiscountLine(
  baseLines: readonly InvoiceLine[],
  discount: InvoiceDiscount | undefined,
  discountCents: number,
): readonly InvoiceLine[] {
  if (discountCents <= 0 || discount === undefined) return baseLines;
  const suffix = discount.memo !== undefined && discount.memo.length > 0 ? `: ${discount.memo}` : '';
  const line: InvoiceLine = {
    kind: 'discount',
    sourceId: `disc-${randomUUID().slice(0, 8)}`,
    description: `Client Discount (${discount.reason})${suffix}`,
    amountCents: -discountCents,
  };
  return [...baseLines, line];
}

/** Return true if a TimeEntry passes the Hard Approved-Only & non-held WIP gate for invoicing. */
export function isInvoiceableTimeEntry(entry: TimeEntry, engId: string, issueDate: string): boolean {
  if (entry.engagementId !== engId || !entry.billable || entry.wipHeld === true) return false;
  return entry.reviewState === 'approved' && entry.invoiceId === null && entry.date <= issueDate;
}

/** Fixed-fee invoices bill milestones; hourly and progress engagements still bill time. */
function billsTimeEntries(ledger: TimeBillingLedger, engId: string): boolean {
  return ledger.engagements.find((e) => e.id === engId)?.billingModel !== 'fixed-fee';
}

/** Collect approved, non-held billable time and expense lines for an engagement up to issueDate. */
export function collectTimeAndExpenseLines(ledger: TimeBillingLedger, engId: string, issueDate: string): InvoiceLine[] {
  const timeLines: InvoiceLine[] = billsTimeEntries(ledger, engId)
    ? ledger.timeEntries
      .filter((t) => isInvoiceableTimeEntry(t, engId, issueDate))
      .map((t) => ({ kind: 'time', sourceId: t.id, description: `Time (${t.billedMinutes}m): ${t.description}`, amountCents: t.amountCents }))
    : [];
  const expLines: InvoiceLine[] = ledger.expenses
    .filter((e) => e.engagementId === engId && e.billable && e.invoiceId === null && e.date <= issueDate)
    .map((e) => ({ kind: 'expense', sourceId: e.id, description: `Expense (${e.category}): ${e.description}`, amountCents: e.amountCents }));
  return [...timeLines, ...expLines];
}

/** Time entries measured on a fixed-fee invoice without adding hourly charges. */
export function collectFixedFeeMeasuredTimeIds(ledger: TimeBillingLedger, engId: string, issueDate: string): readonly string[] {
  if (billsTimeEntries(ledger, engId)) return [];
  return ledger.timeEntries.filter((t) => isInvoiceableTimeEntry(t, engId, issueDate)).map((t) => t.id);
}

/** Collect due milestones and approved WIP adjustments for an engagement up to issueDate. */
export function collectMilestoneAndAdjLines(ledger: TimeBillingLedger, engId: string, issueDate: string): InvoiceLine[] {
  const msLines: InvoiceLine[] = ledger.milestones
    .filter((m) => m.engagementId === engId && m.billedInvoiceId === null && m.dueDate <= issueDate)
    .map((m) => ({ kind: 'milestone', sourceId: m.id, description: `Milestone: ${m.title}`, amountCents: m.amountCents }));
  const adjLines: InvoiceLine[] = ledger.wipAdjustments
    .filter((a) => a.engagementId === engId && a.status === 'approved' && a.invoiceId === null && a.date <= issueDate)
    .map((a) => ({ kind: 'wip-adjustment', sourceId: a.id, description: `WIP Adjustment (${a.reason}): ${a.memo}`, amountCents: a.deltaCents }));
  return [...msLines, ...adjLines];
}
