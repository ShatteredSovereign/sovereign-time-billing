/**
 * SHA-256 hash-chained audit append/verify primitives with optional workstation attribution.
 */
import { createHash } from 'node:crypto';
import type { AuditLogEvent, TimeBillingLedger } from './types.ts';

/** Data contract or operation for GENESIS_HASH. */
export const GENESIS_HASH = '0'.repeat(64);

/** Optional workstation / target attribution bound into an audit row hash. */
export interface AuditAttribution {
  readonly workstation?: string;
  readonly clientId?: string | null;
  readonly targetStaffId?: string | null;
  readonly actorStaffId?: string | null;
}

function attributionSuffix(row: AuditAttribution): string {
  if (row.workstation === undefined) return '';
  return `|${row.workstation}|${row.clientId ?? ''}|${row.targetStaffId ?? ''}|${row.actorStaffId ?? ''}`;
}

/**
 * Compute SHA-256 hash for an audit log row. Legacy rows (no workstation) keep the original
 * 4-field preimage; attributed rows bind workstation, clientId, targetStaffId, actorStaffId.
 */
export function computeAuditHash(
  prevHash: string,
  seq: number,
  action: string,
  refId: string,
): string {
  return createHash('sha256')
    .update(`${prevHash}|${seq}|${action}|${refId}`)
    .digest('hex');
}

/** Compute the hash of a stored audit row, binding attribution when the row carries a workstation. */
export function computeAuditRowHash(row: AuditLogEvent): string {
  const suffix = attributionSuffix(row);
  return createHash('sha256')
    .update(`${row.prevHash}|${row.seq}|${row.action}|${row.refId}${suffix}`)
    .digest('hex');
}

function attributionFields(a: AuditAttribution | undefined): Partial<AuditLogEvent> {
  if (a === undefined || a.workstation === undefined) return {};
  return {
    workstation: a.workstation,
    clientId: a.clientId ?? null,
    targetStaffId: a.targetStaffId ?? null,
    actorStaffId: a.actorStaffId ?? null,
  };
}

/** Input for an audit append; attribution is optional and hash-bound when a workstation is set. */
export interface AppendAuditInput {
  readonly action: string;
  readonly seatId: string | null;
  readonly refId: string;
  readonly attribution?: AuditAttribution;
}

/** Data contract or operation for appendAudit. */
export function appendAudit(ledger: TimeBillingLedger, input: AppendAuditInput): AuditLogEvent {
  const prev = ledger.auditLog[ledger.auditLog.length - 1];
  const prevHash = prev !== undefined ? prev.hash : GENESIS_HASH;
  const seq = ledger.auditLog.length + 1;
  const draft: AuditLogEvent = {
    seq,
    ts: new Date().toISOString(),
    action: input.action,
    seatId: input.seatId,
    refId: input.refId,
    prevHash,
    hash: '',
    ...attributionFields(input.attribution),
  };
  const event: AuditLogEvent = { ...draft, hash: computeAuditRowHash(draft) };
  ledger.auditLog.push(event);
  return event;
}

/** Append an immutable hash-chained audit event to the ledger. */
export function appendAuditEvent(
  ledger: TimeBillingLedger,
  action: string,
  seatId: string | null,
  refId: string,
): AuditLogEvent {
  return appendAudit(ledger, { action, seatId, refId });
}

/** Append a hash-chained audit event with workstation/target attribution bound into its hash. */
export function appendAttributedAuditRow(ledger: TimeBillingLedger, input: AppendAuditInput): AuditLogEvent {
  const attribution = input.attribution ?? { workstation: 'unknown-workstation' };
  return appendAudit(ledger, { ...input, attribution });
}

