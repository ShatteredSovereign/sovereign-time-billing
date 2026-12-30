/**
 * Practice UI mutations that reuse the existing Time & Billing engine.
 */
import { fail } from '../core/index.ts';
import {
  addBillingCode,
  addClient,
  addEngagement,
  addStaff,
  addTimeEntry,
  approveInvoice,
  loadLedger,
  recordPayment,
  recordTrustDeposit,
  recordTrustDisbursement,
  saveLedger,
  transferTrustToOperating,
  type BillingCodeCategory,
  type EngagementType,
  type PaymentRecord,
  type TimeBillingLedger,
} from '../domain/index.ts';
import { createStandaloneContext } from '../module-contract/index.ts';
import { parseDollarCents, parseHoursToMinutes, parseOptionalDollarCents, requireSafeText, slugId, uniqueId } from './practice-parse.ts';
import { applyOpsAction } from './practice-ops-actions.ts';

const CODE_CATEGORIES: ReadonlySet<string> = new Set(['billable', 'non_billable', 'admin', 'pto', 'cpe']);
const ENGAGEMENT_TYPES: ReadonlySet<string> = new Set(['tax', 'audit', 'advisory', 'bookkeeping']);
const PAYMENT_METHODS: ReadonlySet<string> = new Set(['ach', 'check', 'wire', 'card']);
const TRUST_KINDS: ReadonlySet<string> = new Set(['deposit', 'refund', 'disbursement', 'transfer']);

function text(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? requireSafeText(value, key) : '';
}

function required(body: Record<string, unknown>, key: string, label: string): string {
  const value = text(body, key).trim();
  if (value.length === 0) fail('INVALID_INPUT', `${label} is required`);
  return value;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function dateOrToday(body: Record<string, unknown>): string {
  const value = text(body, 'date').trim();
  return value.length > 0 ? value : todayIso();
}

function idsOf(rows: readonly { readonly id: string }[]): Set<string> {
  return new Set(rows.map((row) => row.id));
}

function addStaffAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const name = required(body, 'name', 'Staff name');
  const title = text(body, 'title').trim() || 'Staff';
  return addStaff(ledger, {
    id: uniqueId(slugId(name, 'staff'), idsOf(ledger.staff)),
    name,
    title,
    standardRateCents: parseDollarCents(required(body, 'rate', 'Billing rate'), 'Billing rate'),
    costRateCents: parseOptionalDollarCents(text(body, 'costRate'), 'Cost rate'),
  });
}

function addClientAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const name = required(body, 'name', 'Client name');
  return addClient(ledger, {
    id: uniqueId(slugId(name, 'client'), idsOf(ledger.clients)),
    name,
    email: text(body, 'email').trim(),
  });
}

function addCodeAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const code = required(body, 'code', 'Billing code');
  const category = text(body, 'category').trim() || 'billable';
  if (!CODE_CATEGORIES.has(category)) fail('INVALID_INPUT', 'Choose a billing code category');
  return addBillingCode(ledger, {
    id: uniqueId(`code-${slugId(code, 'code')}`, idsOf(ledger.billingCodes)),
    code,
    name: required(body, 'name', 'Billing code name'),
    category: category as BillingCodeCategory,
  });
}

function addEngagementAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const name = required(body, 'name', 'Engagement name');
  const type = text(body, 'type').trim() || 'tax';
  if (!ENGAGEMENT_TYPES.has(type)) fail('INVALID_INPUT', 'Choose an engagement type');
  const yearRaw = text(body, 'year').trim() || String(new Date().getUTCFullYear());
  const taxYear = Number(yearRaw);
  return addEngagement(ledger, {
    id: uniqueId(slugId(name, 'engagement'), idsOf(ledger.engagements)),
    clientId: required(body, 'clientId', 'Client'),
    name,
    type: type as EngagementType,
    billingModel: 'hourly',
    taxYear,
  });
}

function addTimeAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const codeId = text(body, 'billingCodeId').trim();
  return addTimeEntry(ledger, {
    staffId: required(body, 'staffId', 'Staff'),
    engagementId: required(body, 'engagementId', 'Engagement'),
    date: dateOrToday(body),
    minutes: parseHoursToMinutes(required(body, 'hours', 'Hours')),
    description: required(body, 'description', 'Description'),
    billable: body['billable'] !== false,
    billingCodeId: codeId.length > 0 ? codeId : null,
  });
}

function approveInvoiceAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  return approveInvoice(ledger, required(body, 'invoiceId', 'Invoice'), createStandaloneContext());
}

function recordPaymentAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const method = text(body, 'method').trim() || 'check';
  if (!PAYMENT_METHODS.has(method)) fail('INVALID_INPUT', 'Choose a payment method');
  return recordPayment(ledger, {
    invoiceId: required(body, 'invoiceId', 'Invoice'),
    date: dateOrToday(body),
    amountCents: parseDollarCents(required(body, 'amount', 'Payment amount'), 'Payment amount'),
    method: method as PaymentRecord['method'],
    reference: required(body, 'reference', 'Payment reference'),
  }, createStandaloneContext());
}

function trustDeposit(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  return recordTrustDeposit(ledger, {
    clientId: required(body, 'clientId', 'Client'),
    date: dateOrToday(body),
    amountCents: parseDollarCents(required(body, 'amount', 'Trust amount'), 'Trust amount'),
    reference: required(body, 'reference', 'Trust reference'),
    memo: text(body, 'memo').trim() || 'Client retainer deposit',
  }, createStandaloneContext());
}

function trustOutflow(ledger: TimeBillingLedger, body: Record<string, unknown>, kind: 'refund' | 'disbursement'): unknown {
  return recordTrustDisbursement(ledger, {
    clientId: required(body, 'clientId', 'Client'),
    date: dateOrToday(body),
    amountCents: parseDollarCents(required(body, 'amount', 'Trust amount'), 'Trust amount'),
    type: kind,
    reference: required(body, 'reference', 'Trust reference'),
    memo: text(body, 'memo').trim() || (kind === 'refund' ? 'Client trust refund' : 'Trust disbursement'),
  }, createStandaloneContext());
}

function trustTransfer(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  return transferTrustToOperating(ledger, {
    clientId: required(body, 'clientId', 'Client'),
    invoiceId: required(body, 'invoiceId', 'Invoice'),
    date: dateOrToday(body),
    amountCents: parseDollarCents(required(body, 'amount', 'Trust amount'), 'Trust amount'),
    reference: required(body, 'reference', 'Trust reference'),
  }, createStandaloneContext());
}

function trustAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const kind = text(body, 'kind').trim() || 'deposit';
  if (!TRUST_KINDS.has(kind)) fail('INVALID_INPUT', 'Choose a trust activity');
  if (kind === 'deposit') return trustDeposit(ledger, body);
  if (kind === 'transfer') return trustTransfer(ledger, body);
  return trustOutflow(ledger, body, kind === 'refund' ? 'refund' : 'disbursement');
}

const ACTIONS: ReadonlyMap<string, (ledger: TimeBillingLedger, body: Record<string, unknown>) => unknown> = new Map([
  ['staff', addStaffAction],
  ['client', addClientAction],
  ['code', addCodeAction],
  ['engagement', addEngagementAction],
  ['time', addTimeAction],
  ['invoice-approve', approveInvoiceAction],
  ['payment', recordPaymentAction],
  ['trust', trustAction],
]);

/** Apply one practice action, persist the ledger, and return the engine result. */
export function applyPracticeAction(dataDir: string, body: import('./practice-http.ts').PracticeBody): unknown {
  const action = text(body, 'action').trim();
  const handler = ACTIONS.get(action);
  if (handler === undefined) {
    const extra = applyOpsAction(dataDir, action, body);
    if (extra === null) fail('INVALID_INPUT', 'Unknown practice action');
    return extra;
  }
  const ledger = loadLedger(dataDir);
  const result = handler(ledger, body);
  saveLedger(dataDir, ledger);
  return result;
}
