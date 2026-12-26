/**
 * Single & batch invoicing, invoice approval, payment application, and credit memos.
 */
import { createHash, randomUUID } from 'node:crypto';
import {
  assertInSet,
  assertIsoDate,
  assertNonEmptyText,
  assertPositiveCents,
  fail,
  sumCents,
} from '../core/index.ts';
import {
  assertSeatPermission,
  assertSegregationOfDuties,
  type SuiteContextState,
} from '../module-contract/index.ts';
import { appendAuditEvent } from './store.ts';
import type { CreditMemo, Invoice, InvoiceLine, PaymentRecord, TimeBillingLedger } from './types.ts';

const MAX_REF_LEN = 120;
const MAX_REASON_LEN = 300;

const PAYMENT_METHODS: ReadonlySet<PaymentRecord['method']> = new Set([
  'ach', 'check', 'wire', 'card', 'trust-transfer',
]);

/** Data contract for GenerateInvoiceInput. */
export interface GenerateInvoiceInput {
  readonly engagementId: string;
  readonly issueDate: string;
  readonly dueDate: string;
}

function collectTimeAndExpenseLines(ledger: TimeBillingLedger, engId: string, issueDate: string): InvoiceLine[] {
  const timeLines: InvoiceLine[] = ledger.timeEntries
    .filter((t) => t.engagementId === engId && t.billable && t.invoiceId === null && t.date <= issueDate)
    .map((t) => ({ kind: 'time', sourceId: t.id, description: `Time (${t.minutes}m): ${t.description}`, amountCents: t.amountCents }));
  const expLines: InvoiceLine[] = ledger.expenses
    .filter((e) => e.engagementId === engId && e.billable && e.invoiceId === null && e.date <= issueDate)
    .map((e) => ({ kind: 'expense', sourceId: e.id, description: `Expense (${e.category}): ${e.description}`, amountCents: e.amountCents }));
  return [...timeLines, ...expLines];
}

function collectMilestoneAndAdjLines(ledger: TimeBillingLedger, engId: string, issueDate: string): InvoiceLine[] {
  const msLines: InvoiceLine[] = ledger.milestones
    .filter((m) => m.engagementId === engId && m.billedInvoiceId === null && m.dueDate <= issueDate)
    .map((m) => ({ kind: 'milestone', sourceId: m.id, description: `Milestone: ${m.title}`, amountCents: m.amountCents }));
  const adjLines: InvoiceLine[] = ledger.wipAdjustments
    .filter((a) => a.engagementId === engId && a.status === 'approved' && a.invoiceId === null && a.date <= issueDate)
    .map((a) => ({ kind: 'wip-adjustment', sourceId: a.id, description: `WIP Adjustment (${a.reason}): ${a.memo}`, amountCents: a.deltaCents }));
  return [...msLines, ...adjLines];
}

function collectEngagementLines(ledger: TimeBillingLedger, engId: string, issueDate: string): InvoiceLine[] {
  return [
    ...collectTimeAndExpenseLines(ledger, engId, issueDate),
    ...collectMilestoneAndAdjLines(ledger, engId, issueDate),
  ];
}

function lockItems<T extends { readonly id: string }>(
  items: T[],
  ids: ReadonlySet<string>,
  updater: (item: T) => T,
): void {
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item !== undefined && ids.has(item.id)) items[i] = updater(item);
  }
}

function lockBilledSources(ledger: TimeBillingLedger, lines: readonly InvoiceLine[], invoiceId: string): void {
  const ids = new Set(lines.map((l) => l.sourceId));
  lockItems(ledger.timeEntries, ids, (t) => ({ ...t, invoiceId }));
  lockItems(ledger.expenses, ids, (e) => ({ ...e, invoiceId }));
  lockItems(ledger.milestones, ids, (m) => ({ ...m, billedInvoiceId: invoiceId }));
  lockItems(ledger.wipAdjustments, ids, (a) => ({ ...a, invoiceId }));
}

function buildInvoiceObject(
  ledger: TimeBillingLedger,
  clientId: string,
  input: GenerateInvoiceInput,
  lines: readonly InvoiceLine[],
): Invoice {
  const subtotalCents = sumCents(lines.map((l) => l.amountCents));
  if (subtotalCents <= 0) fail('INVALID_INPUT', 'Invoice subtotal must be strictly positive');
  const seq = ledger.nextInvoiceSeq;
  const invoiceNumber = `INV-${input.issueDate.slice(0, 4)}-${String(seq).padStart(4, '0')}`;
  const idempotencyKey = createHash('sha256')
    .update(`${input.engagementId}|${input.issueDate}|${lines.map((l) => l.sourceId).join(',')}`)
    .digest('hex');
  (ledger as { nextInvoiceSeq: number }).nextInvoiceSeq = seq + 1;
  return {
    id: `inv-${randomUUID().slice(0, 8)}`,
    invoiceNumber,
    clientId,
    engagementId: input.engagementId,
    issueDate: input.issueDate,
    dueDate: input.dueDate,
    status: 'draft',
    lines,
    subtotalCents,
    creditCents: 0,
    paidCents: 0,
    balanceCents: subtotalCents,
    createdBySeatId: null,
    approvedBySeatId: null,
    idempotencyKey,
  };
}

/** Generate a single engagement invoice from unbilled time, expenses, due milestones, and approved WIP adjustments. */
export function generateEngagementInvoice(
  ledger: TimeBillingLedger,
  input: GenerateInvoiceInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): Invoice {
  assertSeatPermission(context, 'invoice:create');
  const engagement = ledger.engagements.find((e) => e.id === input.engagementId);
  if (engagement === undefined) fail('NOT_FOUND', `Engagement not found: ${input.engagementId}`);
  const issueDate = assertIsoDate(input.issueDate, 'issueDate');
  const dueDate = assertIsoDate(input.dueDate, 'dueDate');
  if (dueDate < issueDate) fail('INVALID_INPUT', 'dueDate cannot precede issueDate');

  const lines = collectEngagementLines(ledger, engagement.id, issueDate);
  if (lines.length === 0) fail('STATE_CONFLICT', `No billable WIP items found for engagement: ${engagement.id}`);

  const draft = buildInvoiceObject(ledger, engagement.clientId, { engagementId: engagement.id, issueDate, dueDate }, lines);
  const invoice: Invoice = { ...draft, createdBySeatId: context.activeSeatId };
  ledger.invoices.push(invoice);
  lockBilledSources(ledger, lines, invoice.id);
  appendAuditEvent(ledger, 'invoice:create', context.activeSeatId, invoice.invoiceNumber);
  return invoice;
}

/** Batch-invoice all active engagements that have positive unbilled WIP as of issueDate. */
export function batchGenerateInvoices(
  ledger: TimeBillingLedger,
  issueDate: string,
  dueDate: string,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): readonly Invoice[] {
  assertSeatPermission(context, 'invoice:create');
  const created: Invoice[] = [];
  for (const eng of ledger.engagements) {
    if (eng.status !== 'active') continue;
    const lines = collectEngagementLines(ledger, eng.id, issueDate);
    if (lines.length === 0 || sumCents(lines.map((l) => l.amountCents)) <= 0) continue;
    created.push(generateEngagementInvoice(ledger, { engagementId: eng.id, issueDate, dueDate }, context));
  }
  return created;
}

/** Approve a draft invoice (enforces RBAC + segregation of duties). */
export function approveInvoice(
  ledger: TimeBillingLedger,
  invoiceId: string,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): Invoice {
  assertSeatPermission(context, 'invoice:approve');
  const idx = ledger.invoices.findIndex((i) => i.id === invoiceId);
  const inv = idx >= 0 ? ledger.invoices[idx] : undefined;
  if (inv === undefined) fail('NOT_FOUND', `Invoice not found: ${invoiceId}`);
  if (inv.status !== 'draft') fail('STATE_CONFLICT', `Invoice ${inv.invoiceNumber} is already ${inv.status}`);
  assertSegregationOfDuties(context, inv.createdBySeatId, 'invoice');
  const updated: Invoice = { ...inv, status: 'approved', approvedBySeatId: context.activeSeatId };
  ledger.invoices[idx] = updated;
  appendAuditEvent(ledger, 'invoice:approve', context.activeSeatId, inv.invoiceNumber);
  return updated;
}

/** Data contract for RecordPaymentInput. */
export interface RecordPaymentInput {
  readonly invoiceId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly method: PaymentRecord['method'];
  readonly reference: string;
}

/** Apply a payment to an approved invoice (prevents overpayment). */
export function recordPayment(
  ledger: TimeBillingLedger,
  input: RecordPaymentInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): PaymentRecord {
  assertSeatPermission(context, 'payment:record');
  const idx = ledger.invoices.findIndex((i) => i.id === input.invoiceId);
  const inv = idx >= 0 ? ledger.invoices[idx] : undefined;
  if (inv === undefined) fail('NOT_FOUND', `Invoice not found: ${input.invoiceId}`);
  if (inv.status !== 'approved') fail('STATE_CONFLICT', `Invoice ${inv.invoiceNumber} must be approved before payment`);
  const amount = assertPositiveCents(input.amountCents, 'payment amountCents');
  if (amount > inv.balanceCents) fail('INVALID_INPUT', 'Payment exceeds remaining invoice balance');

  const payment: PaymentRecord = {
    id: `pay-${randomUUID().slice(0, 8)}`,
    invoiceId: inv.id,
    clientId: inv.clientId,
    date: assertIsoDate(input.date, 'payment date'),
    amountCents: amount,
    method: assertInSet(input.method, PAYMENT_METHODS, 'payment method'),
    reference: assertNonEmptyText(input.reference, 'payment reference', MAX_REF_LEN),
  };
  const newBalance = inv.balanceCents - amount;
  ledger.invoices[idx] = {
    ...inv,
    paidCents: inv.paidCents + amount,
    balanceCents: newBalance,
    status: newBalance === 0 ? 'paid' : 'approved',
  };
  ledger.payments.push(payment);
  appendAuditEvent(ledger, 'payment:record', context.activeSeatId, payment.id);
  return payment;
}

/** Data contract for IssueCreditMemoInput. */
export interface IssueCreditMemoInput {
  readonly invoiceId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly reason: string;
}

/** Issue a credit memo reducing an approved invoice's open balance. */
export function issueCreditMemo(
  ledger: TimeBillingLedger,
  input: IssueCreditMemoInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): CreditMemo {
  assertSeatPermission(context, 'invoice:approve');
  const idx = ledger.invoices.findIndex((i) => i.id === input.invoiceId);
  const inv = idx >= 0 ? ledger.invoices[idx] : undefined;
  if (inv === undefined) fail('NOT_FOUND', `Invoice not found: ${input.invoiceId}`);
  if (inv.status !== 'approved') fail('STATE_CONFLICT', 'Credit memo requires approved invoice');
  const amount = assertPositiveCents(input.amountCents, 'credit amountCents');
  if (amount > inv.balanceCents) fail('INVALID_INPUT', 'Credit memo exceeds open invoice balance');

  const memo: CreditMemo = {
    id: `cm-${randomUUID().slice(0, 8)}`,
    invoiceId: inv.id,
    clientId: inv.clientId,
    date: assertIsoDate(input.date, 'credit memo date'),
    amountCents: amount,
    reason: assertNonEmptyText(input.reason, 'credit memo reason', MAX_REASON_LEN),
  };
  const newBalance = inv.balanceCents - amount;
  ledger.invoices[idx] = {
    ...inv,
    creditCents: inv.creditCents + amount,
    balanceCents: newBalance,
    status: newBalance === 0 ? 'paid' : 'approved',
  };
  ledger.creditMemos.push(memo);
  appendAuditEvent(ledger, 'credit-memo:issue', context.activeSeatId, memo.id);
  return memo;
}
