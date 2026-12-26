/**
 * 30/60/90/120+ AR aging buckets and client account statements.
 */
import { assertIsoDate, daysBetweenIsoDates, fail, sumCents } from '../core/index.ts';
import type { Invoice, TimeBillingLedger } from './types.ts';

/** Data contract for ArAgingRow. */
export interface ArAgingRow {
  readonly clientId: string;
  readonly clientName: string;
  readonly currentCents: number;
  readonly days1To30Cents: number;
  readonly days31To60Cents: number;
  readonly days61To90Cents: number;
  readonly days91To120Cents: number;
  readonly daysOver120Cents: number;
  readonly totalOpenCents: number;
}

const AGING_BUCKET_30 = 30;
const AGING_BUCKET_60 = 60;
const AGING_BUCKET_90 = 90;
const AGING_BUCKET_120 = 120;

interface MutableBuckets {
  current: number;
  d30: number;
  d60: number;
  d90: number;
  d120: number;
  over120: number;
}

function addToBucket(b: MutableBuckets, daysPastDue: number, amountCents: number): void {
  if (daysPastDue <= 0) b.current += amountCents;
  else if (daysPastDue <= AGING_BUCKET_30) b.d30 += amountCents;
  else if (daysPastDue <= AGING_BUCKET_60) b.d60 += amountCents;
  else if (daysPastDue <= AGING_BUCKET_90) b.d90 += amountCents;
  else if (daysPastDue <= AGING_BUCKET_120) b.d120 += amountCents;
  else b.over120 += amountCents;
}

/** Compute 30/60/90/120+ AR aging buckets per client as of a given YYYY-MM-DD date. */
export function computeArAging(ledger: TimeBillingLedger, asOfDate: string): readonly ArAgingRow[] {
  assertIsoDate(asOfDate, 'asOfDate');
  return ledger.clients.map((client) => {
    const b: MutableBuckets = { current: 0, d30: 0, d60: 0, d90: 0, d120: 0, over120: 0 };
    const openInvs = ledger.invoices.filter(
      (i) => i.clientId === client.id && i.status === 'approved' && i.balanceCents > 0,
    );
    for (const inv of openInvs) {
      addToBucket(b, daysBetweenIsoDates(inv.dueDate, asOfDate), inv.balanceCents);
    }
    return {
      clientId: client.id,
      clientName: client.name,
      currentCents: b.current,
      days1To30Cents: b.d30,
      days31To60Cents: b.d60,
      days61To90Cents: b.d90,
      days91To120Cents: b.d120,
      daysOver120Cents: b.over120,
      totalOpenCents: b.current + b.d30 + b.d60 + b.d90 + b.d120 + b.over120,
    };
  });
}

/** Data contract for ClientStatement. */
export interface ClientStatement {
  readonly clientId: string;
  readonly clientName: string;
  readonly asOfDate: string;
  readonly invoices: readonly Invoice[];
  readonly totalBilledCents: number;
  readonly totalPaidCents: number;
  readonly totalCreditCents: number;
  readonly balanceDueCents: number;
}

/** Build an account statement for a single client. */
export function buildClientStatement(
  ledger: TimeBillingLedger,
  clientId: string,
  asOfDate: string,
): ClientStatement {
  assertIsoDate(asOfDate, 'asOfDate');
  const client = ledger.clients.find((c) => c.id === clientId);
  if (client === undefined) fail('NOT_FOUND', `Client not found: ${clientId}`);
  const invoices = ledger.invoices.filter(
    (i) => i.clientId === clientId && i.status !== 'void' && i.issueDate <= asOfDate,
  );
  return {
    clientId: client.id,
    clientName: client.name,
    asOfDate,
    invoices,
    totalBilledCents: sumCents(invoices.map((i) => i.subtotalCents)),
    totalPaidCents: sumCents(invoices.map((i) => i.paidCents)),
    totalCreditCents: sumCents(invoices.map((i) => i.creditCents)),
    balanceDueCents: sumCents(invoices.map((i) => i.balanceCents)),
  };
}
