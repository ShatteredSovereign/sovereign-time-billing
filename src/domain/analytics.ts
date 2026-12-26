/**
 * Firm utilization, billing/collection realization, profitability, and unbilled WIP aging.
 * All money is integer cents; percentages are basis points (FM-023).
 */
import { assertIsoDate, computePercentBps, daysBetweenIsoDates, sumCents } from '../core/index.ts';
import { computeStaffMetrics, type StaffMetricsRow } from './wip.ts';
import type { Invoice, TimeBillingLedger } from './types.ts';

const AGE_30 = 30;
const AGE_60 = 60;
const AGE_90 = 90;
const MINUTES_PER_HOUR = 60;

/** Unbilled WIP aging buckets in integer cents. */
export interface WipAgingBuckets {
  readonly days0To30Cents: number;
  readonly days31To60Cents: number;
  readonly days61To90Cents: number;
  readonly daysOver90Cents: number;
  readonly totalCents: number;
}

/** Client or engagement profitability using billed or collected revenue. */
export interface MarginRow {
  readonly id: string;
  readonly name: string;
  readonly billedCents: number;
  readonly collectedCents: number;
  readonly staffCostCents: number;
  readonly hardCostCents: number;
  readonly billedMarginCents: number;
  readonly collectedMarginCents: number;
  readonly billedMarginBps: number;
  readonly collectedMarginBps: number;
}

/** Firm-wide utilization, realization, profitability, and WIP aging report. */
export interface FirmAnalyticsReport {
  readonly asOfDate: string;
  readonly staff: readonly StaffMetricsRow[];
  readonly firmUtilizationBps: number;
  readonly billingRealizationBps: number;
  readonly collectionRealizationBps: number;
  /**
   * Effective realization in basis points: collectedCents / standardWipCents * 10000.
   * Uses cash collected against standard-rate WIP so write-downs and credits cannot inflate yield.
   */
  readonly effectiveRealizationBps: number;
  /**
   * Effective hourly rate in integer cents per worked hour: collectedCents / workedHours.
   * Fail-safe 0 when billable/worked hours are 0.
   */
  readonly effectiveHourlyRateCents: number;
  readonly standardWipCents: number;
  readonly billedCents: number;
  readonly collectedCents: number;
  readonly clients: readonly MarginRow[];
  readonly engagements: readonly MarginRow[];
  readonly wipAging: WipAgingBuckets;
}

function isOperatingInvoice(inv: Invoice): boolean {
  return inv.status !== 'void' && inv.status !== 'draft' && inv.purpose !== 'trust-replenishment';
}

/** Net billed cents after credits/write-downs; never overstates revenue. */
function invoiceBilledCents(inv: Invoice): number {
  return (inv.totalCents ?? inv.subtotalCents) - inv.creditCents;
}

function emptyAging(): { d30: number; d60: number; d90: number; over: number } {
  return { d30: 0, d60: 0, d90: 0, over: 0 };
}

function addAging(b: { d30: number; d60: number; d90: number; over: number }, ageDays: number, cents: number): void {
  if (ageDays <= AGE_30) b.d30 += cents;
  else if (ageDays <= AGE_60) b.d60 += cents;
  else if (ageDays <= AGE_90) b.d90 += cents;
  else b.over += cents;
}

function ageUnbilledItem(asOfDate: string, itemDate: string, cents: number, b: { d30: number; d60: number; d90: number; over: number }): void {
  if (itemDate > asOfDate) return;
  addAging(b, Math.max(0, daysBetweenIsoDates(itemDate, asOfDate)), cents);
}

function collectUnbilledAgingItems(ledger: TimeBillingLedger): readonly { date: string; cents: number }[] {
  const time = ledger.timeEntries.filter((t) => t.billable && t.invoiceId === null).map((t) => ({ date: t.date, cents: t.amountCents }));
  const exp = ledger.expenses.filter((e) => e.billable && e.invoiceId === null).map((e) => ({ date: e.date, cents: e.amountCents }));
  const adj = ledger.wipAdjustments.filter((a) => a.status === 'approved' && a.invoiceId === null).map((a) => ({ date: a.date, cents: a.deltaCents }));
  return [...time, ...exp, ...adj];
}

/** Compute unbilled WIP aging buckets (0-30, 31-60, 61-90, 90+) as of a date. */
export function computeUnbilledWipAging(ledger: TimeBillingLedger, asOfDate: string): WipAgingBuckets {
  assertIsoDate(asOfDate, 'asOfDate');
  const b = emptyAging();
  for (const item of collectUnbilledAgingItems(ledger)) {
    ageUnbilledItem(asOfDate, item.date, item.cents, b);
  }
  return {
    days0To30Cents: b.d30, days31To60Cents: b.d60, days61To90Cents: b.d90, daysOver90Cents: b.over,
    totalCents: b.d30 + b.d60 + b.d90 + b.over,
  };
}

function staffCostFor(ledger: TimeBillingLedger, pred: (clientId: string, engagementId: string) => boolean): number {
  return sumCents(ledger.timeEntries.filter((t) => pred(t.clientId, t.engagementId)).map((t) => t.costCents));
}

/** Unbilled hard costs (disbursements/expenses) that would otherwise overstate margin. */
function hardCostFor(ledger: TimeBillingLedger, pred: (clientId: string, engagementId: string) => boolean): number {
  return sumCents(
    ledger.expenses.filter((e) => e.invoiceId === null && pred(e.clientId, e.engagementId)).map((e) => e.amountCents),
  );
}

interface MarginInput {
  readonly id: string;
  readonly name: string;
  readonly billedCents: number;
  readonly collectedCents: number;
  readonly staffCostCents: number;
  readonly hardCostCents: number;
}

function marginRow(input: MarginInput): MarginRow {
  const totalCostCents = input.staffCostCents + input.hardCostCents;
  const billedMarginCents = input.billedCents - totalCostCents;
  const collectedMarginCents = input.collectedCents - totalCostCents;
  return {
    id: input.id, name: input.name, billedCents: input.billedCents, collectedCents: input.collectedCents,
    staffCostCents: input.staffCostCents, hardCostCents: input.hardCostCents, billedMarginCents, collectedMarginCents,
    billedMarginBps: computePercentBps(billedMarginCents, input.billedCents),
    collectedMarginBps: computePercentBps(collectedMarginCents, input.collectedCents),
  };
}

function invoicesFor(ledger: TimeBillingLedger, pred: (inv: Invoice) => boolean): Invoice[] {
  return ledger.invoices.filter((inv) => isOperatingInvoice(inv) && pred(inv));
}

function clientMargins(ledger: TimeBillingLedger): MarginRow[] {
  return ledger.clients.map((c) => {
    const invs = invoicesFor(ledger, (i) => i.clientId === c.id);
    return marginRow({
      id: c.id, name: c.name,
      billedCents: sumCents(invs.map(invoiceBilledCents)),
      collectedCents: sumCents(invs.map((i) => i.paidCents)),
      staffCostCents: staffCostFor(ledger, (clientId) => clientId === c.id),
      hardCostCents: hardCostFor(ledger, (clientId) => clientId === c.id),
    });
  });
}

function engagementMargins(ledger: TimeBillingLedger): MarginRow[] {
  return ledger.engagements.map((e) => {
    const invs = invoicesFor(ledger, (i) => i.engagementId === e.id);
    return marginRow({
      id: e.id, name: e.name,
      billedCents: sumCents(invs.map(invoiceBilledCents)),
      collectedCents: sumCents(invs.map((i) => i.paidCents)),
      staffCostCents: staffCostFor(ledger, (_c, engagementId) => engagementId === e.id),
      hardCostCents: hardCostFor(ledger, (_c, engagementId) => engagementId === e.id),
    });
  });
}

/** Integer cents per worked hour; returns 0 when worked hours are 0. */
function effectiveHourlyRateCents(collectedCents: number, billableMinutes: number): number {
  if (billableMinutes <= 0) return 0;
  const scaled = collectedCents * MINUTES_PER_HOUR;
  const half = Math.floor(billableMinutes / 2);
  return Math.floor((scaled + half) / billableMinutes);
}

/** Compute firm utilization, realization, profitability, and unbilled WIP aging. */
export function computeFirmAnalytics(ledger: TimeBillingLedger, asOfDate: string): FirmAnalyticsReport {
  assertIsoDate(asOfDate, 'asOfDate');
  const staff = computeStaffMetrics(ledger);
  const billableMinutes = sumCents(staff.map((s) => s.billableMinutes));
  const targetMinutes = sumCents(staff.map((s) => s.targetMinutes));
  const standardWipCents = sumCents(staff.map((s) => s.standardValueCents));
  const operating = ledger.invoices.filter(isOperatingInvoice);
  const billedCents = sumCents(operating.map(invoiceBilledCents));
  const collectedCents = sumCents(operating.map((i) => i.paidCents));
  const billedFromTime = sumCents(staff.map((s) => s.billedValueCents));
  return {
    asOfDate, staff,
    firmUtilizationBps: computePercentBps(billableMinutes, targetMinutes),
    billingRealizationBps: computePercentBps(billedFromTime, standardWipCents),
    collectionRealizationBps: computePercentBps(collectedCents, billedCents),
    effectiveRealizationBps: computePercentBps(collectedCents, standardWipCents),
    effectiveHourlyRateCents: effectiveHourlyRateCents(collectedCents, billableMinutes),
    standardWipCents, billedCents, collectedCents,
    clients: clientMargins(ledger),
    engagements: engagementMargins(ledger),
    wipAging: computeUnbilledWipAging(ledger, asOfDate),
  };
}
