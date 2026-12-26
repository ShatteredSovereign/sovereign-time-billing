/**
 * Workstation/PC attribution for the hash-chained audit trail and access-event helpers.
 */
import { hostname } from 'node:os';
import { appendAttributedAuditRow, type AuditAttribution } from './audit-chain.ts';
import type { AuditLogEvent, TimeBillingLedger } from './types.ts';

const MAX_WORKSTATION_LEN = 64;
const UNSAFE_WORKSTATION_RE = /[^A-Za-z0-9._-]+/g;
const INVISIBLE_RE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

/** Data contract or operation for AccessEventKind. */
export type AccessEventKind = 'access:view' | 'access:export' | 'access:denied';

/** Actor attribution carried on access audit events. */
export interface AccessAuditContext {
  readonly seatId: string | null;
  readonly actorStaffId?: string | null;
  readonly workstation?: string | undefined;
  readonly clientId?: string | null;
  readonly targetStaffId?: string | null;
}

/**
 * Normalize a workstation identifier: strip invisible/bidi characters (FM-012), replace any
 * character outside [A-Za-z0-9._-] (including the hash delimiter "|"), and bound length.
 */
export function sanitizeWorkstation(raw: string): string {
  const cleaned = raw.normalize('NFKC').replace(INVISIBLE_RE, '').replace(UNSAFE_WORKSTATION_RE, '-');
  const trimmed = cleaned.replace(/^-+|-+$/g, '').slice(0, MAX_WORKSTATION_LEN);
  return trimmed.length > 0 ? trimmed : 'unknown-workstation';
}

function localHostname(): string {
  try {
    return hostname();
  } catch {
    // intentional-fallback: hostname lookup failure must not block audit writes; attribution degrades to a fixed label.
    return 'unknown-workstation';
  }
}

/** Resolve caller-supplied workstation id or fall back to the sanitized local PC hostname. */
export function resolveWorkstation(supplied?: string): string {
  if (supplied !== undefined && supplied.trim() !== '') return sanitizeWorkstation(supplied);
  return sanitizeWorkstation(localHostname());
}

function toAttribution(ctx: AccessAuditContext): AuditAttribution {
  return {
    workstation: resolveWorkstation(ctx.workstation),
    clientId: ctx.clientId ?? null,
    targetStaffId: ctx.targetStaffId ?? null,
    actorStaffId: ctx.actorStaffId ?? null,
  };
}

/** Append any domain event with workstation attribution bound into the hash chain. */
export function appendAttributedAuditEvent(
  ledger: TimeBillingLedger,
  action: string,
  refId: string,
  ctx: AccessAuditContext,
): AuditLogEvent {
  return appendAttributedAuditRow(ledger, { action, seatId: ctx.seatId, refId, attribution: toAttribution(ctx) });
}

/** Record an explicit access:view / access:export / access:denied event. */
export function recordAccessEvent(
  ledger: TimeBillingLedger,
  kind: AccessEventKind,
  resource: string,
  ctx: AccessAuditContext,
): AuditLogEvent {
  return appendAttributedAuditRow(ledger, {
    action: kind, seatId: ctx.seatId, refId: resource, attribution: toAttribution(ctx),
  });
}

/** One owner-review flag raised by deterministic snooping detection. */
export interface AccessAnomaly {
  readonly seatId: string;
  readonly actorStaffId: string | null;
  readonly kind: 'repeated_denied' | 'cross_staff_snooping' | 'multi_workstation_denials';
  readonly count: number;
  readonly targetStaffIds: readonly string[];
  readonly workstations: readonly string[];
  readonly firstSeq: number;
  readonly lastSeq: number;
}

/** Data contract or operation for REPEATED_DENIED_THRESHOLD. */
export const REPEATED_DENIED_THRESHOLD = 3;

interface DenialBucket {
  seatId: string;
  actorStaffId: string | null;
  denied: number;
  crossStaff: number;
  targets: Set<string>;
  workstations: Set<string>;
  firstSeq: number;
  lastSeq: number;
}

function bucketFor(buckets: Map<string, DenialBucket>, row: AuditLogEvent): DenialBucket {
  const seatId = row.seatId ?? 'unknown-seat';
  const existing = buckets.get(seatId);
  if (existing !== undefined) return existing;
  const fresh: DenialBucket = {
    seatId, actorStaffId: row.actorStaffId ?? null, denied: 0, crossStaff: 0,
    targets: new Set(), workstations: new Set(), firstSeq: row.seq, lastSeq: row.seq,
  };
  buckets.set(seatId, fresh);
  return fresh;
}

function isCrossStaff(row: AuditLogEvent): boolean {
  const target = row.targetStaffId ?? null;
  if (target === null) return false;
  return target !== (row.actorStaffId ?? null);
}

function noteDenial(b: DenialBucket, row: AuditLogEvent): void {
  b.denied += 1;
  b.lastSeq = row.seq;
  if (row.workstation !== undefined) b.workstations.add(row.workstation);
  if (!isCrossStaff(row) || !row.targetStaffId) return;
  b.crossStaff += 1;
  b.targets.add(row.targetStaffId);
}

function collectDenials(ledger: TimeBillingLedger): Map<string, DenialBucket> {
  const buckets = new Map<string, DenialBucket>();
  for (const row of ledger.auditLog) {
    if (row.action === 'access:denied') noteDenial(bucketFor(buckets, row), row);
  }
  return buckets;
}

function flagsForBucket(b: DenialBucket, threshold: number): AccessAnomaly[] {
  const base = {
    seatId: b.seatId, actorStaffId: b.actorStaffId, targetStaffIds: [...b.targets].sort(),
    workstations: [...b.workstations].sort(), firstSeq: b.firstSeq, lastSeq: b.lastSeq,
  };
  const out: AccessAnomaly[] = [];
  if (b.crossStaff > 0) out.push({ ...base, kind: 'cross_staff_snooping', count: b.crossStaff });
  if (b.denied >= threshold) out.push({ ...base, kind: 'repeated_denied', count: b.denied });
  if (b.workstations.size > 1) out.push({ ...base, kind: 'multi_workstation_denials', count: b.workstations.size });
  return out;
}

/**
 * Deterministically flag seats with cross-staff snooping attempts, repeated denied access
 * (>= threshold, default 3), or denials spread across multiple workstations, for owner review.
 */
export function detectAccessAnomalies(
  ledger: TimeBillingLedger,
  threshold: number = REPEATED_DENIED_THRESHOLD,
): readonly AccessAnomaly[] {
  const safeThreshold = Number.isSafeInteger(threshold) && threshold >= 1 ? threshold : REPEATED_DENIED_THRESHOLD;
  const out: AccessAnomaly[] = [];
  for (const b of collectDenials(ledger).values()) out.push(...flagsForBucket(b, safeThreshold));
  return out;
}
