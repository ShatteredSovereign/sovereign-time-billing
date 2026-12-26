/**
 * IOLTA bank-fee absorption from the firm operating buffer (ABA / LA Rule 1.15).
 * Bank service charges never reduce client trust principal.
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
import { appendAuditEvent } from './store.ts';
import { getClientTrustBalanceCents } from './trust.ts';
import { FIRM_TRUST_BUFFER_ID } from './trust-engagement.ts';
import type { TimeBillingLedger, TrustTransaction } from './types.ts';

const MAX_TRUST_REF_LEN = 120;
const MAX_TRUST_MEMO_LEN = 300;

/** Input for depositing firm operating funds into the IOLTA fee buffer. */
export interface FirmTrustBufferDepositInput {
  readonly date: string;
  readonly amountCents: number;
  readonly reference: string;
  readonly memo: string;
}

/** Input for absorbing a trust-account bank service charge from the firm buffer. */
export interface TrustBankFeeInput {
  readonly date: string;
  readonly amountCents: number;
  readonly reference: string;
  readonly memo: string;
}

/** Current firm IOLTA operating-buffer balance in integer cents. */
export function getFirmTrustBufferCents(ledger: TimeBillingLedger): number {
  return getClientTrustBalanceCents(ledger, FIRM_TRUST_BUFFER_ID);
}

function clientPrincipalWouldGoNegative(ledger: TimeBillingLedger): boolean {
  return ledger.clients.some((c) => getClientTrustBalanceCents(ledger, c.id) < 0);
}

function pushBufferTx(
  ledger: TimeBillingLedger,
  tx: TrustTransaction,
  action: string,
  seatId: string | null,
): TrustTransaction {
  ledger.trustTransactions.push(tx);
  appendAuditEvent(ledger, action, seatId, tx.id);
  return tx;
}

/** Deposit firm operating funds into the IOLTA buffer used to absorb bank fees. */
export function depositFirmTrustBuffer(
  ledger: TimeBillingLedger,
  input: FirmTrustBufferDepositInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): TrustTransaction {
  assertSeatPermission(context, 'trust:deposit');
  const amount = assertPositiveCents(input.amountCents, 'firm buffer amountCents');
  const current = getFirmTrustBufferCents(ledger);
  return pushBufferTx(ledger, {
    id: `tr-${randomUUID().slice(0, 8)}`,
    clientId: FIRM_TRUST_BUFFER_ID,
    date: assertIsoDate(input.date, 'firm buffer date'),
    type: 'firm-buffer-deposit',
    deltaCents: amount,
    runningBalanceCents: current + amount,
    invoiceId: null,
    reference: assertNonEmptyText(input.reference, 'trust reference', MAX_TRUST_REF_LEN),
    memo: assertNonEmptyText(input.memo, 'trust memo', MAX_TRUST_MEMO_LEN),
    approvedBySeatId: context.activeSeatId,
  }, 'trust:firm-buffer-deposit', context.activeSeatId);
}

function assertFeeAbsorbable(ledger: TimeBillingLedger, amount: number): number {
  const buffer = getFirmTrustBufferCents(ledger);
  if (amount > buffer) {
    fail('TRUST_INSUFFICIENT', `Trust bank fee ${amount} exceeds firm operating buffer ${buffer}`);
  }
  if (clientPrincipalWouldGoNegative(ledger)) {
    fail('TRUST_INSUFFICIENT', 'Trust bank fee refused: a client trust principal is already negative');
  }
  return buffer;
}

/**
 * Absorb a trust-account bank service charge from the firm operating buffer.
 * Fails closed if the buffer is insufficient or any client principal would fall below zero.
 */
export function absorbTrustBankFee(
  ledger: TimeBillingLedger,
  input: TrustBankFeeInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): TrustTransaction {
  assertSeatPermission(context, 'trust:transfer');
  const amount = assertPositiveCents(input.amountCents, 'bank fee amountCents');
  const buffer = assertFeeAbsorbable(ledger, amount);
  const principalsBefore = sumCents(ledger.clients.map((c) => getClientTrustBalanceCents(ledger, c.id)));
  const tx = pushBufferTx(ledger, {
    id: `tr-${randomUUID().slice(0, 8)}`,
    clientId: FIRM_TRUST_BUFFER_ID,
    date: assertIsoDate(input.date, 'bank fee date'),
    type: 'bank-fee',
    deltaCents: -amount,
    runningBalanceCents: buffer - amount,
    invoiceId: null,
    reference: assertNonEmptyText(input.reference, 'trust reference', MAX_TRUST_REF_LEN),
    memo: assertNonEmptyText(input.memo, 'trust memo', MAX_TRUST_MEMO_LEN),
    approvedBySeatId: context.activeSeatId,
  }, 'trust:bank-fee', context.activeSeatId);
  const principalsAfter = sumCents(ledger.clients.map((c) => getClientTrustBalanceCents(ledger, c.id)));
  if (principalsAfter !== principalsBefore || clientPrincipalWouldGoNegative(ledger) || getFirmTrustBufferCents(ledger) < 0) {
    fail('TRUST_INSUFFICIENT', 'Trust bank fee would reduce client principal or firm buffer below zero');
  }
  return tx;
}
