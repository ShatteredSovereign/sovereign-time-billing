/**
 * Draft invoice construction for recurring fees and trust replenishment notices.
 */
import { createHash, randomUUID } from 'node:crypto';
import { assertIsoDate, fail, sumCents } from '../core/index.ts';
import type { Invoice, InvoiceLine, TimeBillingLedger } from './types.ts';
import type { InvoicePurpose } from './types-practice.ts';

/** Spec for a practice-generated draft invoice. */
export interface PracticeInvoiceSpec {
  readonly clientId: string;
  readonly engagementId: string;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly lines: readonly InvoiceLine[];
  readonly purpose: InvoicePurpose;
  readonly createdBySeatId: string | null;
}

function nextInvoiceNumber(ledger: TimeBillingLedger, issueDate: string): string {
  const seq = ledger.nextInvoiceSeq;
  (ledger as { nextInvoiceSeq: number }).nextInvoiceSeq = seq + 1;
  return `INV-${issueDate.slice(0, 4)}-${String(seq).padStart(4, '0')}`;
}

/** Push a strictly positive draft invoice onto the ledger. */
export function pushPracticeInvoice(ledger: TimeBillingLedger, spec: PracticeInvoiceSpec): Invoice {
  const issueDate = assertIsoDate(spec.issueDate, 'issueDate');
  const dueDate = assertIsoDate(spec.dueDate, 'dueDate');
  if (dueDate < issueDate) fail('INVALID_INPUT', 'dueDate cannot precede issueDate');
  const subtotalCents = sumCents(spec.lines.map((l) => l.amountCents));
  if (subtotalCents <= 0) fail('INVALID_INPUT', 'Invoice subtotal must be strictly positive');
  const invoiceNumber = nextInvoiceNumber(ledger, issueDate);
  const idempotencyKey = createHash('sha256')
    .update(`${spec.engagementId}|${issueDate}|${spec.purpose}|${spec.lines.map((l) => l.sourceId).join(',')}`)
    .digest('hex');
  const invoice: Invoice = {
    id: `inv-${randomUUID().slice(0, 8)}`, invoiceNumber, clientId: spec.clientId,
    engagementId: spec.engagementId, issueDate, dueDate, status: 'draft', lines: spec.lines,
    subtotalCents, discountCents: 0, discountReason: null, totalCents: subtotalCents,
    creditCents: 0, paidCents: 0, balanceCents: subtotalCents,
    createdBySeatId: spec.createdBySeatId, approvedBySeatId: null, idempotencyKey,
    purpose: spec.purpose,
  };
  ledger.invoices.push(invoice);
  return invoice;
}
