/**
 * 1-click scoped access elevation requests: staff submit, owner/partner approve or deny.
 */
import { assertNonEmptyText, assertSafeId, fail } from '../core/index.ts';
import { appendAttributedAuditEvent } from './audit.ts';
import {
  auditContext,
  denyAccess,
  requirePrivileged,
  resolveActor,
  type ActorRef,
  type ResolvedActor,
} from './access-policy.ts';
import type { AccessElevationRequest, ElevationGrant, ElevationScope, TimeBillingLedger } from './types.ts';

const SCOPES: readonly ElevationScope[] = ['staff_timesheets', 'compensation', 'realization'];
const GRANTS: readonly ElevationGrant[] = ['session', '24h', 'engagement', 'permanent'];
const HOUR_MS = 3_600_000;
const SESSION_MAX_HOURS = 12;
const DAY_HOURS = 24;
const MAX_REASON_LEN = 280;

/** Data contract or operation for RequestElevationInput. */
export interface RequestElevationInput extends ActorRef {
  readonly id: string;
  readonly scope: string;
  readonly targetStaffId?: string | null;
  readonly engagementId?: string | null;
  readonly reason: string;
}

/** Data contract or operation for DecideElevationInput. */
export interface DecideElevationInput extends ActorRef {
  readonly requestId: string;
  readonly grant?: string;
  readonly nowIso?: string | undefined;
}

function pickFrom<T extends string>(list: readonly T[], value: string, label: string): T {
  const found = list.find((v) => v === value);
  if (found === undefined) fail('INVALID_INPUT', `Unknown ${label}: ${value.slice(0, 32)}`);
  return found;
}

function optionalId(value: string | null | undefined, label: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  return assertSafeId(value, label);
}

function assertScopeTargets(ledger: TimeBillingLedger, scope: ElevationScope, target: string | null, engagement: string | null): void {
  if (scope === 'staff_timesheets' && target === null) fail('INVALID_INPUT', 'staff_timesheets elevation requires targetStaffId');
  if (target !== null && !ledger.staff.some((s) => s.id === target)) fail('NOT_FOUND', `Staff member not found: ${target}`);
  if (engagement !== null && !ledger.engagements.some((e) => e.id === engagement)) {
    fail('NOT_FOUND', `Engagement not found: ${engagement}`);
  }
}

/** Staff submits a scoped elevation request (always starts pending). */
export function requestAccessElevation(ledger: TimeBillingLedger, input: RequestElevationInput): AccessElevationRequest {
  const actor = resolveActor(ledger, input, 'access:elevation-request');
  const id = assertSafeId(input.id, 'request id');
  if (ledger.accessElevations.some((r) => r.id === id)) fail('STATE_CONFLICT', `Elevation request already exists: ${id}`);
  const scope = pickFrom(SCOPES, input.scope, 'elevation scope');
  const targetStaffId = optionalId(input.targetStaffId, 'target staff id');
  const engagementId = optionalId(input.engagementId, 'engagement id');
  assertScopeTargets(ledger, scope, targetStaffId, engagementId);
  const req: AccessElevationRequest = {
    id, requesterSeatId: actor.seatId, requesterStaffId: actor.staffId, scope, targetStaffId, engagementId,
    reason: assertNonEmptyText(input.reason, 'reason', MAX_REASON_LEN),
    status: 'pending', grant: null, decidedBySeatId: null, decidedAt: null, expiresAt: null,
    createdAt: new Date().toISOString(),
  };
  ledger.accessElevations.push(req);
  appendAttributedAuditEvent(ledger, 'access:elevation-request', id, auditContext(actor, targetStaffId));
  return req;
}

function pendingRequest(ledger: TimeBillingLedger, requestId: string): { index: number; req: AccessElevationRequest } {
  const index = ledger.accessElevations.findIndex((r) => r.id === requestId);
  const req = index >= 0 ? ledger.accessElevations[index] : undefined;
  if (req === undefined) fail('NOT_FOUND', `Elevation request not found: ${requestId}`);
  if (req.status !== 'pending') fail('STATE_CONFLICT', `Elevation request ${requestId} is already ${req.status}`);
  return { index, req };
}

function decidingActor(ledger: TimeBillingLedger, input: DecideElevationInput, req: AccessElevationRequest): ResolvedActor {
  const actor = resolveActor(ledger, input, 'access:elevation-decide');
  requirePrivileged(ledger, actor, 'access:elevation-decide');
  if (actor.seatId === req.requesterSeatId || actor.staffId === req.requesterStaffId) {
    denyAccess(ledger, actor, 'access:elevation-self-approve', req.requesterStaffId);
  }
  return actor;
}

function parseNow(nowIso: string | undefined): Date {
  const now = nowIso !== undefined ? new Date(nowIso) : new Date();
  if (!Number.isFinite(now.getTime())) fail('INVALID_INPUT', 'Invalid decision timestamp');
  return now;
}

function expiryFor(grant: ElevationGrant, now: Date): string | null {
  if (grant === 'session') return new Date(now.getTime() + SESSION_MAX_HOURS * HOUR_MS).toISOString();
  if (grant === '24h') return new Date(now.getTime() + DAY_HOURS * HOUR_MS).toISOString();
  return null;
}

function replaceRequest(ledger: TimeBillingLedger, index: number, next: AccessElevationRequest): AccessElevationRequest {
  ledger.accessElevations[index] = next;
  return next;
}

/** Owner/partner approves a pending request with grant session | 24h | engagement | permanent. */
export function approveAccessElevation(ledger: TimeBillingLedger, input: DecideElevationInput): AccessElevationRequest {
  const { index, req } = pendingRequest(ledger, assertSafeId(input.requestId, 'request id'));
  const actor = decidingActor(ledger, input, req);
  const grant = pickFrom(GRANTS, input.grant ?? '', 'elevation grant');
  if (grant === 'engagement' && req.engagementId === null) fail('INVALID_INPUT', 'engagement grant requires the request to name an engagement');
  const now = parseNow(input.nowIso);
  const next = replaceRequest(ledger, index, {
    ...req, status: 'approved', grant, decidedBySeatId: actor.seatId, decidedAt: now.toISOString(), expiresAt: expiryFor(grant, now),
  });
  appendAttributedAuditEvent(ledger, 'access:elevation-approve', `${req.id}:${grant}`, auditContext(actor, req.requesterStaffId));
  return next;
}

/** Owner/partner denies a pending request. */
export function denyAccessElevation(ledger: TimeBillingLedger, input: DecideElevationInput): AccessElevationRequest {
  const { index, req } = pendingRequest(ledger, assertSafeId(input.requestId, 'request id'));
  const actor = decidingActor(ledger, input, req);
  const now = parseNow(input.nowIso);
  const next = replaceRequest(ledger, index, {
    ...req, status: 'denied', decidedBySeatId: actor.seatId, decidedAt: now.toISOString(),
  });
  appendAttributedAuditEvent(ledger, 'access:elevation-deny', req.id, auditContext(actor, req.requesterStaffId));
  return next;
}

/** End all session-scoped grants for a seat (e.g., on sign-out). */
export function endAccessSession(ledger: TimeBillingLedger, ref: ActorRef): number {
  const actor = resolveActor(ledger, ref, 'access:session-end');
  let ended = 0;
  for (let i = 0; i < ledger.accessElevations.length; i += 1) {
    const r = ledger.accessElevations[i];
    if (r === undefined || r.requesterSeatId !== actor.seatId || r.status !== 'approved' || r.grant !== 'session') continue;
    ledger.accessElevations[i] = { ...r, status: 'ended' };
    ended += 1;
  }
  appendAttributedAuditEvent(ledger, 'access:session-end', actor.seatId, auditContext(actor, actor.staffId));
  return ended;
}

function isUnexpired(req: AccessElevationRequest, nowMs: number): boolean {
  if (req.expiresAt === null) return true;
  const exp = Date.parse(req.expiresAt);
  return Number.isFinite(exp) && nowMs < exp;
}

/** Active approved grants for a seat at a given time. */
export function activeGrants(ledger: TimeBillingLedger, seatId: string, nowMs: number = Date.now()): readonly AccessElevationRequest[] {
  return ledger.accessElevations.filter(
    (r) => r.requesterSeatId === seatId && r.status === 'approved' && isUnexpired(r, nowMs),
  );
}
