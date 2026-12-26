/**
 * Visibility decisions for staff isolation: who may see whose rows, and whether compensation is visible.
 */
import { activeGrants } from './access-elevation.ts';
import { assignedEngagements, denyAccess, type ResolvedActor } from './access-policy.ts';
import type { AccessElevationRequest, ElevationScope, TimeBillingLedger } from './types.ts';

/** Row coordinates used for visibility checks. */
export interface ScopedRow {
  readonly staffId: string;
  readonly engagementId: string;
}

/** Data contract or operation for Visibility. */
export interface Visibility {
  readonly canSeeRow: (row: ScopedRow) => boolean;
  readonly canSeeCompensationOf: (staffId: string) => boolean;
}

function grantCoversEngagement(g: AccessElevationRequest, engagementId: string | null): boolean {
  if (g.grant !== 'engagement') return true;
  return engagementId !== null && g.engagementId === engagementId;
}

function grantsFor(grants: readonly AccessElevationRequest[], scope: ElevationScope): readonly AccessElevationRequest[] {
  return grants.filter((g) => g.scope === scope);
}

function timesheetGrantAllows(grants: readonly AccessElevationRequest[], row: ScopedRow): boolean {
  return grantsFor(grants, 'staff_timesheets').some(
    (g) => (g.targetStaffId === null || g.targetStaffId === row.staffId) && grantCoversEngagement(g, row.engagementId),
  );
}

function compensationGrantAllows(grants: readonly AccessElevationRequest[], staffId: string): boolean {
  return grantsFor(grants, 'compensation').some((g) => g.targetStaffId === null || g.targetStaffId === staffId);
}

/** Build visibility predicates for an actor, including active elevation grants. */
export function buildVisibility(ledger: TimeBillingLedger, actor: ResolvedActor, nowMs: number = Date.now()): Visibility {
  const grants = activeGrants(ledger, actor.seatId, nowMs);
  const assigned = actor.tier === 'reviewer' ? assignedEngagements(ledger, actor.staffId) : new Set<string>();
  const privileged = actor.tier === 'privileged';
  return {
    canSeeRow: (row) =>
      privileged || row.staffId === actor.staffId || assigned.has(row.engagementId) || timesheetGrantAllows(grants, row),
    canSeeCompensationOf: (staffId) =>
      privileged || (actor.tier === 'self' && staffId === actor.staffId) || compensationGrantAllows(grants, staffId),
  };
}

/** True if the actor may open a firm-wide realization report (privileged or elevated). */
export function canSeeFirmRealization(ledger: TimeBillingLedger, actor: ResolvedActor, engagementId: string | null): boolean {
  if (actor.tier === 'privileged') return true;
  return grantsFor(activeGrants(ledger, actor.seatId), 'realization').some((g) => grantCoversEngagement(g, engagementId));
}

/** Deny when a self-only actor explicitly asks for another staff member's records. */
export interface TargetCheck {
  readonly actor: ResolvedActor;
  readonly vis: Visibility;
  readonly targetStaffId: string | null;
  readonly resource: string;
}

/** Data contract or operation for assertTargetAllowed. */
export function assertTargetAllowed(ledger: TimeBillingLedger, check: TargetCheck): void {
  const { actor, vis, targetStaffId, resource } = check;
  if (targetStaffId === null || targetStaffId === actor.staffId || actor.tier === 'privileged') return;
  if (vis.canSeeCompensationOf(targetStaffId)) return;
  const granted = grantsFor(activeGrants(ledger, actor.seatId), 'staff_timesheets').some(
    (g) => g.targetStaffId === null || g.targetStaffId === targetStaffId,
  );
  if (actor.tier === 'self' && !granted) denyAccess(ledger, actor, resource, targetStaffId);
}



/** Internal compensation / margin fields never shown to reviewer-tier or ungranted seats. */
export const COMPENSATION_FIELDS: ReadonlySet<string> = new Set([
  'costRateCents',
  'costRateCentsPerHour',
  'effectiveCostRateCents',
  'costCents',
  'staffCostCents',
  'totalCostCents',
  'grossMarginCents',
  'marginCents',
  'marginBps',
]);

/** Return a shallow copy with compensation fields removed (keys omitted, not nulled). */
export function redactCompensation<T extends object>(row: T): T {
  const kept = Object.entries(row).filter(([key]) => !COMPENSATION_FIELDS.has(key));
  return Object.fromEntries(kept) as T;
}

/** Redact compensation unless the predicate allows it for the row's staff member. */
export function redactUnless<T extends object>(row: T, allowed: boolean): T {
  return allowed ? { ...row } : redactCompensation(row);
}
