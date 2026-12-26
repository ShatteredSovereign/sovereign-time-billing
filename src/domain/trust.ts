/**
 * Strict segregated Client Trust / IOLTA Accounting Engine.
 */
import { randomUUID } from 'node:crypto';
import {
  assertIsoDate,
  assertNonEmptyText,
  assertPositiveCents,
  fail,
  sumCents,
} from '../core/index.ts';
import { assertSeatPermission, type SuiteContextState } from '../module-contract/index.ts';
import { recordPayment } from './invoicing.ts';
import { appendAuditEvent } from './store.ts';
import {
  assertClientTrustTarget,
  getEngagementTrustBalanceCents,
  optionalEngagementId,
  withEngagement,
} from './trust-engagement.ts';
import type { Invoice, TimeBillingLedger, TrustTransaction } from './types.ts';

export {
  FIRM_TRUST_BUFFER_ID,
  clientHasEngagementTrustAllocation,
  engagementHasTrustAllocation,
  getEngagementTrustBalanceCents,
} from './trust-engagement.ts';

const MAX_TRUST_REF_LEN = 120;
const MAX_TRUST_MEMO_LEN = 300;

/** Compute the current segregated trust balance (in cents) for one client. */
export function getClientTrustBalanceCents(ledger: TimeBillingLedger, clientId: string): number {
  return sumCents(
    ledger.trustTransactions
      .filter((t) => t.clientId === clientId)
      .map((t) => t.deltaCents),
  );
}

/** Return total trust liability across all clients (must equal sum of individual balances). */
export function getTotalTrustLiabilityCents(ledger: TimeBillingLedger): number {
  return sumCents(ledger.trustTransactions.map((t) => t.deltaCents));
}

/** Data contract for TrustDepositInput. */
export interface TrustDepositInput {
  readonly clientId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly reference: string;
  readonly memo: string;
  readonly engagementId?: string;
}

/** Record a client retainer / IOLTA trust deposit into the client's segregated subledger. */
export function recordTrustDeposit(
  ledger: TimeBillingLedger,
  input: TrustDepositInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): TrustTransaction {
  assertSeatPermission(context, 'trust:deposit');
  assertClientTrustTarget(ledger, input.clientId);
  const amount = assertPositiveCents(input.amountCents, 'deposit amountCents');
  const current = getClientTrustBalanceCents(ledger, input.clientId);
  const engagementId = optionalEngagementId(ledger, input.clientId, input.engagementId);
  const tx = withEngagement({
    id: `tr-${randomUUID().slice(0, 8)}`,
    clientId: input.clientId,
    date: assertIsoDate(input.date, 'trust deposit date'),
    type: 'deposit',
    deltaCents: amount,
    runningBalanceCents: current + amount,
    invoiceId: null,
    reference: assertNonEmptyText(input.reference, 'trust reference', MAX_TRUST_REF_LEN),
    memo: assertNonEmptyText(input.memo, 'trust memo', MAX_TRUST_MEMO_LEN),
    approvedBySeatId: context.activeSeatId,
  }, engagementId);
  ledger.trustTransactions.push(tx);
  appendAuditEvent(ledger, 'trust:deposit', context.activeSeatId, tx.id);
  return tx;
}

/** Data contract for TrustDisbursementInput. */
export interface TrustDisbursementInput {
  readonly clientId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly type: 'disbursement' | 'refund';
  readonly reference: string;
  readonly memo: string;
  readonly engagementId?: string;
}

/** Record a client trust refund or third-party disbursement (fails closed if balance would go negative). */
export function recordTrustDisbursement(
  ledger: TimeBillingLedger,
  input: TrustDisbursementInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): TrustTransaction {
  assertSeatPermission(context, 'trust:transfer');
  assertClientTrustTarget(ledger, input.clientId);
  const amount = assertPositiveCents(input.amountCents, 'disbursement amountCents');
  const current = getClientTrustBalanceCents(ledger, input.clientId);
  const engagementId = optionalEngagementId(ledger, input.clientId, input.engagementId);
  if (amount > current) {
    fail('TRUST_INSUFFICIENT', `Insufficient segregated trust funds for client ${input.clientId}: requested ${amount}, available ${current}`);
  }
  if (engagementId !== null && amount > getEngagementTrustBalanceCents(ledger, engagementId)) {
    fail('TRUST_INSUFFICIENT', `Insufficient engagement trust funds for ${engagementId}`);
  }
  const tx = withEngagement({
    id: `tr-${randomUUID().slice(0, 8)}`,
    clientId: input.clientId,
    date: assertIsoDate(input.date, 'trust disbursement date'),
    type: input.type,
    deltaCents: -amount,
    runningBalanceCents: current - amount,
    invoiceId: null,
    reference: assertNonEmptyText(input.reference, 'trust reference', MAX_TRUST_REF_LEN),
    memo: assertNonEmptyText(input.memo, 'trust memo', MAX_TRUST_MEMO_LEN),
    approvedBySeatId: context.activeSeatId,
  }, engagementId);
  ledger.trustTransactions.push(tx);
  appendAuditEvent(ledger, `trust:${input.type}`, context.activeSeatId, tx.id);
  return tx;
}

/** Data contract for TrustTransferToOperatingInput. */
export interface TrustTransferToOperatingInput {
  readonly clientId: string;
  readonly invoiceId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly reference: string;
}

function validateTransferTarget(
  ledger: TimeBillingLedger,
  input: TrustTransferToOperatingInput,
): { readonly invoice: Invoice; readonly currentTrust: number; readonly amount: number } {
  const invoice = ledger.invoices.find((i) => i.id === input.invoiceId);
  if (invoice === undefined) fail('NOT_FOUND', `Invoice not found: ${input.invoiceId}`);
  if (invoice.clientId !== input.clientId) {
    fail('TRUST_COMMINGLING', `Refusing cross-client trust transfer: trust client ${input.clientId} != invoice client ${invoice.clientId}`);
  }
  if (invoice.status !== 'approved') {
    fail('STATE_CONFLICT', `Trust transfer requires an approved invoice; ${invoice.invoiceNumber} is ${invoice.status}`);
  }
  const amount = assertPositiveCents(input.amountCents, 'transfer amountCents');
  const currentTrust = getClientTrustBalanceCents(ledger, input.clientId);
  if (amount > currentTrust) {
    fail('TRUST_INSUFFICIENT', `Insufficient segregated trust funds for client ${input.clientId}: requested ${amount}, available ${currentTrust}`);
  }
  if (amount > invoice.balanceCents) fail('INVALID_INPUT', 'Trust transfer exceeds open invoice balance');
  return { invoice, currentTrust, amount };
}

/** Transfer earned retainer funds from Client Trust (IOLTA) to Operating against an approved invoice. */
export function transferTrustToOperating(
  ledger: TimeBillingLedger,
  input: TrustTransferToOperatingInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): TrustTransaction {
  assertSeatPermission(context, 'trust:transfer');
  const { invoice, currentTrust, amount } = validateTransferTarget(ledger, input);
  recordPayment(
    ledger,
    { invoiceId: invoice.id, date: input.date, amountCents: amount, method: 'trust-transfer', reference: input.reference },
    context,
  );
  const tx: TrustTransaction = {
    id: `tr-${randomUUID().slice(0, 8)}`,
    clientId: input.clientId,
    date: assertIsoDate(input.date, 'transfer date'),
    type: 'transfer-to-operating',
    deltaCents: -amount,
    runningBalanceCents: currentTrust - amount,
    invoiceId: invoice.id,
    reference: assertNonEmptyText(input.reference, 'transfer reference', MAX_TRUST_REF_LEN),
    memo: `Earned fee transfer for ${invoice.invoiceNumber}`,
    approvedBySeatId: context.activeSeatId,
  };
  ledger.trustTransactions.push(tx);
  appendAuditEvent(ledger, 'trust:transfer-to-operating', context.activeSeatId, tx.id);
  return tx;
}

function trustTxsAsOf(ledger: TimeBillingLedger, asOfDate: string | undefined): readonly TrustTransaction[] {
  if (asOfDate === undefined) return ledger.trustTransactions;
  const asOf = assertIsoDate(asOfDate, 'asOfDate');
  return ledger.trustTransactions.filter((t) => t.date <= asOf);
}

/**
 * Verify trust invariants: every client (and firm-buffer) balance >= 0.
 * When `asOfDate` is set, only ledger entries dated on or before that date are replayed
 * so historical three-way reconciliations stay deterministic after later postings.
 */
export function verifyTrustInvariants(
  ledger: TimeBillingLedger,
  asOfDate?: string,
): { readonly ok: boolean; readonly totalLiabilityCents: number } {
  const txs = trustTxsAsOf(ledger, asOfDate);
  const totalLiabilityCents = sumCents(txs.map((t) => t.deltaCents));
  const balances = new Map<string, number>();
  for (const tx of txs) {
    const next = (balances.get(tx.clientId) ?? 0) + tx.deltaCents;
    const runningMismatch = asOfDate === undefined && next !== tx.runningBalanceCents;
    if (next < 0 || runningMismatch) return { ok: false, totalLiabilityCents };
    balances.set(tx.clientId, next);
  }
  return { ok: true, totalLiabilityCents };
}
