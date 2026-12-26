/**
 * Seat registry and role policy for strict self-only staff time/compensation isolation.
 * Role and staff identity always come from the persisted seat registry, never from caller claims.
 */
import { assertSafeId, fail } from '../core/index.ts';
import { appendAttributedAuditEvent, recordAccessEvent, resolveWorkstation, type AccessAuditContext } from './audit.ts';
import type { AccessRole, AccessSeat, TimeBillingLedger } from './types.ts';

/** Data contract or operation for AccessTier. */
export type AccessTier = 'privileged' | 'reviewer' | 'self';

const ROLE_TIERS: ReadonlyMap<string, AccessTier> = new Map<string, AccessTier>([
  ['owner', 'privileged'],
  ['partner', 'privileged'],
  ['payroll_admin', 'privileged'],
  ['manager', 'reviewer'],
  ['senior', 'reviewer'],
  ['reviewer', 'reviewer'],
  ['preparer', 'self'],
  ['staff', 'self'],
  ['bookkeeper', 'self'],
  ['read-only', 'self'],
]);

/** Data contract or operation for ACCESS_ROLES:. */
export const ACCESS_ROLES: readonly AccessRole[] = [
  'owner', 'partner', 'payroll_admin', 'manager', 'senior', 'reviewer', 'preparer', 'staff', 'bookkeeper', 'read-only',
];

/** Resolved, registry-backed actor for an access-controlled query. */
export interface ResolvedActor {
  readonly seatId: string;
  readonly staffId: string;
  readonly role: AccessRole;
  readonly tier: AccessTier;
  readonly workstation: string;
}

/** Caller-supplied seat reference (only the seat id is trusted; role is looked up). */
export interface ActorRef {
  readonly seatId: string;
  readonly workstation?: string | undefined;
}

/** Map a role to its isolation tier; unknown roles fail closed to self-only. */
export function tierForRole(role: string): AccessTier {
  return ROLE_TIERS.get(role) ?? 'self';
}

/** Data contract or operation for auditContext. */
export function auditContext(actor: ResolvedActor, targetStaffId: string | null, clientId: string | null = null): AccessAuditContext {
  return {
    seatId: actor.seatId,
    actorStaffId: actor.staffId,
    workstation: actor.workstation,
    targetStaffId,
    clientId,
  };
}

/** Record a denied-access audit event and throw ACCESS_DENIED (fail closed). */
export function denyAccess(ledger: TimeBillingLedger, actor: ResolvedActor, resource: string, targetStaffId: string | null): never {
  recordAccessEvent(ledger, 'access:denied', resource, auditContext(actor, targetStaffId));
  fail('ACCESS_DENIED', `Seat "${actor.seatId}" is not permitted to access ${resource}`);
}

function findSeat(ledger: TimeBillingLedger, seatId: string): AccessSeat | undefined {
  return ledger.accessSeats.find((s) => s.seatId === seatId && s.active);
}

/** Resolve a seat id to its registered staff member and role; unknown/inactive seats are denied and audited. */
export function resolveActor(ledger: TimeBillingLedger, ref: ActorRef, resource: string): ResolvedActor {
  const seat = typeof ref.seatId === 'string' ? findSeat(ledger, ref.seatId) : undefined;
  const workstation = resolveWorkstation(ref.workstation);
  if (seat === undefined) {
    const seatId = typeof ref.seatId === 'string' ? ref.seatId.slice(0, 64) : null;
    recordAccessEvent(ledger, 'access:denied', resource, { seatId, workstation });
    fail('ACCESS_DENIED', `Unknown or inactive seat for ${resource}`);
  }
  return { seatId: seat.seatId, staffId: seat.staffId, role: seat.role, tier: tierForRole(seat.role), workstation };
}

/** Require the actor to be owner/partner/payroll_admin, else deny and audit. */
export function requirePrivileged(ledger: TimeBillingLedger, actor: ResolvedActor, resource: string): void {
  if (actor.tier !== 'privileged') denyAccess(ledger, actor, resource, null);
}

/** Data contract or operation for RegisterSeatInput. */
export interface RegisterSeatInput {
  readonly seatId: string;
  readonly staffId: string;
  readonly role: string;
  readonly actorSeatId?: string | undefined;
  readonly workstation?: string | undefined;
}

function parseRole(role: string): AccessRole {
  const found = ACCESS_ROLES.find((r) => r === role);
  if (found === undefined) fail('INVALID_INPUT', `Unknown access role: ${role.slice(0, 32)}`);
  return found;
}

function assertBootstrapOrPrivileged(ledger: TimeBillingLedger, input: RegisterSeatInput, role: AccessRole): void {
  if (ledger.accessSeats.length === 0) {
    if (tierForRole(role) !== 'privileged') {
      fail('ACCESS_DENIED', 'The first registered seat must be owner, partner, or payroll_admin');
    }
    return;
  }
  const actor = resolveActor(ledger, { seatId: input.actorSeatId ?? '', workstation: input.workstation }, 'access:seat-register');
  requirePrivileged(ledger, actor, 'access:seat-register');
}

/** Register a seat. The first seat must be privileged; later seats require a privileged actor seat. */
export function registerAccessSeat(ledger: TimeBillingLedger, input: RegisterSeatInput): AccessSeat {
  const seatId = assertSafeId(input.seatId, 'seat id');
  const staffId = assertSafeId(input.staffId, 'staff id');
  const role = parseRole(input.role);
  if (!ledger.staff.some((s) => s.id === staffId)) fail('NOT_FOUND', `Staff member not found: ${staffId}`);
  if (ledger.accessSeats.some((s) => s.seatId === seatId)) fail('STATE_CONFLICT', `Seat already registered: ${seatId}`);
  assertBootstrapOrPrivileged(ledger, input, role);
  const seat: AccessSeat = { seatId, staffId, role, active: true, createdAt: new Date().toISOString() };
  ledger.accessSeats.push(seat);
  appendAttributedAuditEvent(ledger, 'access:seat-register', seatId, {
    seatId: input.actorSeatId ?? seatId, workstation: input.workstation, targetStaffId: staffId,
  });
  return seat;
}

/** Data contract or operation for AssignEngagementInput. */
export interface AssignEngagementInput {
  readonly actorSeatId: string;
  readonly engagementId: string;
  readonly staffId: string;
  readonly workstation?: string | undefined;
}

/** Assign a reviewer/senior staff member to an engagement (privileged actors only). */
export function assignEngagementReviewer(ledger: TimeBillingLedger, input: AssignEngagementInput): void {
  const actor = resolveActor(ledger, { seatId: input.actorSeatId, workstation: input.workstation }, 'access:assign');
  requirePrivileged(ledger, actor, 'access:assign');
  const engagementId = assertSafeId(input.engagementId, 'engagement id');
  const staffId = assertSafeId(input.staffId, 'staff id');
  if (!ledger.engagements.some((e) => e.id === engagementId)) fail('NOT_FOUND', `Engagement not found: ${engagementId}`);
  if (!ledger.staff.some((s) => s.id === staffId)) fail('NOT_FOUND', `Staff member not found: ${staffId}`);
  const exists = ledger.engagementAssignments.some((a) => a.engagementId === engagementId && a.staffId === staffId);
  if (!exists) ledger.engagementAssignments.push({ engagementId, staffId });
  appendAttributedAuditEvent(ledger, 'access:assign', engagementId, auditContext(actor, staffId));
}

/** Engagement ids a staff member is assigned to review. */
export function assignedEngagements(ledger: TimeBillingLedger, staffId: string): ReadonlySet<string> {
  return new Set(ledger.engagementAssignments.filter((a) => a.staffId === staffId).map((a) => a.engagementId));
}
