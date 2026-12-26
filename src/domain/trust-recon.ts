/**
 * Formal monthly IOLTA three-way trust reconciliation (exact integer cents, fail-closed).
 */
import {
  assertIsoDate,
  assertNonNegativeCents,
  assertSafeId,
  fail,
  sumCents,
} from '../core/index.ts';
import { appendAuditEvent } from './store.ts';
import { classifyStaleTrustChecks } from './trust-checks.ts';
import { FIRM_TRUST_BUFFER_ID } from './trust-engagement.ts';
import { verifyTrustInvariants } from './trust.ts';
import type { TimeBillingLedger } from './types.ts';
import type { StaleTrustCheck, TrustBankStatement } from './types-practice.ts';

export {
  classifyStaleTrustChecks,
  clearTrustOutstandingCheck,
  recordTrustOutstandingCheck,
  type RecordTrustOutstandingCheckInput,
} from './trust-checks.ts';
export {
  absorbTrustBankFee,
  depositFirmTrustBuffer,
  getFirmTrustBufferCents,
  type FirmTrustBufferDepositInput,
  type TrustBankFeeInput,
} from './trust-fees.ts';

/** Input for recording a monthly IOLTA bank statement. */
export interface RecordTrustBankStatementInput {
  readonly id: string;
  readonly statementDate: string;
  readonly statementBalanceCents: number;
  readonly depositsInTransitCents: number;
  readonly outstandingChecksCents: number;
}

/** Per-client trust sub-ledger row as of the reconciliation date. */
export interface TrustSubledgerRow {
  readonly clientId: string;
  readonly clientName: string;
  readonly balanceCents: number;
}

/** Three-way trust reconciliation report. */
export interface ThreeWayTrustReconciliation {
  readonly statementId: string;
  readonly statementDate: string;
  readonly statementBalanceCents: number;
  readonly depositsInTransitCents: number;
  readonly outstandingChecksCents: number;
  readonly adjustedBankBalanceCents: number;
  readonly trustBookLedgerBalanceCents: number;
  readonly clientSubledgerSumCents: number;
  readonly bankVsBookVarianceCents: number;
  readonly bookVsSubledgerVarianceCents: number;
  readonly bankVsSubledgerVarianceCents: number;
  readonly invariantsOk: boolean;
  readonly balanced: boolean;
  readonly clients: readonly TrustSubledgerRow[];
  readonly firmBufferCents: number;
  readonly staleChecks: readonly StaleTrustCheck[];
}

/** Record monthly IOLTA bank statement facts for three-way reconciliation. */
export function recordTrustBankStatement(
  ledger: TimeBillingLedger,
  input: RecordTrustBankStatementInput,
): TrustBankStatement {
  const id = assertSafeId(input.id, 'statement id');
  if (ledger.trustBankStatements.some((s) => s.id === id)) {
    fail('STATE_CONFLICT', `Trust bank statement already exists: ${id}`);
  }
  const rec: TrustBankStatement = {
    id,
    statementDate: assertIsoDate(input.statementDate, 'statementDate'),
    statementBalanceCents: assertNonNegativeCents(input.statementBalanceCents, 'statementBalanceCents'),
    depositsInTransitCents: assertNonNegativeCents(input.depositsInTransitCents, 'depositsInTransitCents'),
    outstandingChecksCents: assertNonNegativeCents(input.outstandingChecksCents, 'outstandingChecksCents'),
  };
  ledger.trustBankStatements.push(rec);
  appendAuditEvent(ledger, 'trust:statement', null, id);
  return rec;
}

function bookBalanceAsOf(ledger: TimeBillingLedger, asOfDate: string): number {
  return sumCents(ledger.trustTransactions.filter((t) => t.date <= asOfDate).map((t) => t.deltaCents));
}

function clientBalanceAsOf(ledger: TimeBillingLedger, clientId: string, asOfDate: string): number {
  return sumCents(
    ledger.trustTransactions.filter((t) => t.clientId === clientId && t.date <= asOfDate).map((t) => t.deltaCents),
  );
}

function firmBufferAsOf(ledger: TimeBillingLedger, asOfDate: string): number {
  return clientBalanceAsOf(ledger, FIRM_TRUST_BUFFER_ID, asOfDate);
}

function findStatement(ledger: TimeBillingLedger, statementId: string): TrustBankStatement {
  const found = ledger.trustBankStatements.find((s) => s.id === statementId);
  if (found === undefined) fail('NOT_FOUND', `Trust bank statement not found: ${statementId}`);
  return found;
}

/** Compute the three-way IOLTA reconciliation for a recorded bank statement. */
export function computeThreeWayTrustReconciliation(
  ledger: TimeBillingLedger,
  statementId: string,
): ThreeWayTrustReconciliation {
  const stmt = findStatement(ledger, statementId);
  const clients = ledger.clients.map((c) => ({
    clientId: c.id, clientName: c.name, balanceCents: clientBalanceAsOf(ledger, c.id, stmt.statementDate),
  }));
  const firmBufferCents = firmBufferAsOf(ledger, stmt.statementDate);
  const clientSubledgerSumCents = sumCents([...clients.map((c) => c.balanceCents), firmBufferCents]);
  const trustBookLedgerBalanceCents = bookBalanceAsOf(ledger, stmt.statementDate);
  const adjustedBankBalanceCents =
    stmt.statementBalanceCents + stmt.depositsInTransitCents - stmt.outstandingChecksCents;
  const invariantsOk = verifyTrustInvariants(ledger, stmt.statementDate).ok;
  const bankVsBookVarianceCents = adjustedBankBalanceCents - trustBookLedgerBalanceCents;
  const bookVsSubledgerVarianceCents = trustBookLedgerBalanceCents - clientSubledgerSumCents;
  const bankVsSubledgerVarianceCents = adjustedBankBalanceCents - clientSubledgerSumCents;
  const balanced = bankVsBookVarianceCents === 0 && bookVsSubledgerVarianceCents === 0 && invariantsOk;
  return {
    statementId: stmt.id, statementDate: stmt.statementDate,
    statementBalanceCents: stmt.statementBalanceCents,
    depositsInTransitCents: stmt.depositsInTransitCents,
    outstandingChecksCents: stmt.outstandingChecksCents,
    adjustedBankBalanceCents, trustBookLedgerBalanceCents, clientSubledgerSumCents,
    bankVsBookVarianceCents, bookVsSubledgerVarianceCents, bankVsSubledgerVarianceCents,
    invariantsOk, balanced, clients, firmBufferCents,
    staleChecks: classifyStaleTrustChecks(ledger, stmt.statementDate),
  };
}

/** Fail closed unless adjusted bank, trust book, and client sub-ledgers match to the cent. */
export function assertThreeWayTrustBalanced(
  ledger: TimeBillingLedger,
  statementId: string,
): ThreeWayTrustReconciliation {
  const report = computeThreeWayTrustReconciliation(ledger, statementId);
  if (!report.balanced) {
    fail(
      'TRUST_OUT_OF_BALANCE',
      `Three-way trust reconciliation out of balance as of ${report.statementDate}: bank-book ${report.bankVsBookVarianceCents}, book-subledger ${report.bookVsSubledgerVarianceCents}`,
    );
  }
  return report;
}
