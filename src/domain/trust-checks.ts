/**
 * Per-check IOLTA outstanding-check register and stale-check flags (ABA / LA Rule 1.15).
 */
import {
  assertIsoDate,
  assertNonEmptyText,
  assertPositiveCents,
  assertSafeId,
  daysBetweenIsoDates,
  fail,
} from '../core/index.ts';
import { appendAuditEvent } from './store.ts';
import type { TimeBillingLedger } from './types.ts';
import type { StaleTrustCheck, StaleTrustCheckSeverity, TrustOutstandingCheck } from './types-practice.ts';

const MAX_CHECK_NUMBER_LEN = 40;
const WARNING_DAYS = 90;
const STALE_DAYS = 180;

/** Input for recording an outstanding trust check with its issue date. */
export interface RecordTrustOutstandingCheckInput {
  readonly id: string;
  readonly clientId: string;
  readonly checkNumber: string;
  readonly issueDate: string;
  readonly amountCents: number;
}

function requireClient(ledger: TimeBillingLedger, clientId: string): void {
  if (!ledger.clients.some((c) => c.id === clientId)) fail('NOT_FOUND', `Client not found: ${clientId}`);
}

/** Record an outstanding trust check so stale-dating can be evaluated per check. */
export function recordTrustOutstandingCheck(
  ledger: TimeBillingLedger,
  input: RecordTrustOutstandingCheckInput,
): TrustOutstandingCheck {
  const id = assertSafeId(input.id, 'outstanding check id');
  if (ledger.trustOutstandingChecks.some((c) => c.id === id)) {
    fail('STATE_CONFLICT', `Outstanding trust check already exists: ${id}`);
  }
  const clientId = assertSafeId(input.clientId, 'client id');
  requireClient(ledger, clientId);
  const rec: TrustOutstandingCheck = {
    id, clientId,
    checkNumber: assertNonEmptyText(input.checkNumber, 'checkNumber', MAX_CHECK_NUMBER_LEN),
    issueDate: assertIsoDate(input.issueDate, 'issueDate'),
    amountCents: assertPositiveCents(input.amountCents, 'check amountCents'),
    clearedDate: null,
  };
  ledger.trustOutstandingChecks.push(rec);
  appendAuditEvent(ledger, 'trust:check-issue', null, id);
  return rec;
}

/** Mark an outstanding trust check cleared on the given date. */
export function clearTrustOutstandingCheck(
  ledger: TimeBillingLedger,
  checkId: string,
  clearedDate: string,
): TrustOutstandingCheck {
  const idx = ledger.trustOutstandingChecks.findIndex((c) => c.id === checkId);
  const existing = idx >= 0 ? ledger.trustOutstandingChecks[idx] : undefined;
  if (existing === undefined) fail('NOT_FOUND', `Outstanding trust check not found: ${checkId}`);
  if (existing.clearedDate !== null) fail('STATE_CONFLICT', `Trust check ${checkId} is already cleared`);
  const cleared = assertIsoDate(clearedDate, 'clearedDate');
  if (cleared < existing.issueDate) fail('INVALID_INPUT', 'clearedDate cannot precede issueDate');
  const updated: TrustOutstandingCheck = { ...existing, clearedDate: cleared };
  ledger.trustOutstandingChecks[idx] = updated;
  appendAuditEvent(ledger, 'trust:check-clear', null, checkId);
  return updated;
}

function isOpenAsOf(check: TrustOutstandingCheck, statementDate: string): boolean {
  if (check.issueDate > statementDate) return false;
  return check.clearedDate === null || check.clearedDate > statementDate;
}

function staleSeverity(ageDays: number): StaleTrustCheckSeverity | null {
  if (ageDays > STALE_DAYS) return 'stale-escheatment';
  if (ageDays > WARNING_DAYS) return 'warning';
  return null;
}

function toStaleFlag(check: TrustOutstandingCheck, statementDate: string): StaleTrustCheck | null {
  const ageDays = Math.max(0, daysBetweenIsoDates(check.issueDate, statementDate));
  const severity = staleSeverity(ageDays);
  if (severity === null) return null;
  return {
    id: check.id, clientId: check.clientId, checkNumber: check.checkNumber,
    issueDate: check.issueDate, amountCents: check.amountCents, ageDays, severity,
  };
}

/**
 * Flag outstanding trust checks older than 90 days (warning) or 180 days
 * (stale / escheatment review) relative to `statementDate`.
 */
export function classifyStaleTrustChecks(
  ledger: TimeBillingLedger,
  statementDate: string,
): readonly StaleTrustCheck[] {
  const asOf = assertIsoDate(statementDate, 'statementDate');
  const flags: StaleTrustCheck[] = [];
  for (const check of ledger.trustOutstandingChecks) {
    if (!isOpenAsOf(check, asOf)) continue;
    const flag = toStaleFlag(check, asOf);
    if (flag !== null) flags.push(flag);
  }
  return flags;
}
