/**
 * Actor-scoped queries for time entries, staff records, WIP, and realization reports.
 * Every query records access:view / access:export, and denials record access:denied (fail closed).
 */
import { fail } from '../core/index.ts';
import { recordAccessEvent, type AccessEventKind } from './audit.ts';
import {
  assertTargetAllowed,
  buildVisibility,
  canSeeFirmRealization,
  type Visibility,
} from './access-scope.ts';
import { auditContext, denyAccess, requirePrivileged, resolveActor, type ActorRef, type ResolvedActor } from './access-policy.ts';
import { redactUnless } from './access-scope.ts';
import { computeSeparatedRealization, type SeparatedRealizationReport } from './workbench-ops.ts';
import { computeStaffMetrics, type StaffMetricsRow } from './wip.ts';
import type { StaffMember, TimeBillingLedger, TimeEntry } from './types.ts';

/** Data contract for ScopedQuery. */
export interface ScopedQuery extends ActorRef {
  readonly staffId?: string | null;
  readonly engagementId?: string | null;
  readonly export?: boolean;
}

/** Resolved query context shared by scoped views. */
/** Data contract for QueryCtx. */
export interface QueryCtx {
  readonly actor: ResolvedActor;
  readonly vis: Visibility;
  readonly target: string | null;
  readonly engagementId: string | null;
  readonly kind: AccessEventKind;
}

/** Normalize an optional id filter to string or null. */
export function optional(value: string | null | undefined): string | null {
  return value === undefined || value === null || value === '' ? null : value;
}

/** Resolve the actor and visibility for a scoped query. */
export function openQuery(ledger: TimeBillingLedger, q: ScopedQuery, resource: string): QueryCtx {
  const actor = resolveActor(ledger, q, resource);
  const target = optional(q.staffId);
  const vis = buildVisibility(ledger, actor);
  assertTargetAllowed(ledger, { actor, vis, targetStaffId: target, resource });
  return { actor, vis, target, engagementId: optional(q.engagementId), kind: q.export === true ? 'access:export' : 'access:view' };
}

/** Record the access:view or access:export event for a scoped query. */
export function logView(ledger: TimeBillingLedger, ctx: QueryCtx, resource: string): void {
  recordAccessEvent(ledger, ctx.kind, resource, auditContext(ctx.actor, ctx.target));
}

function matchesFilters(row: { staffId: string; engagementId: string }, ctx: QueryCtx): boolean {
  if (ctx.target !== null && row.staffId !== ctx.target) return false;
  return ctx.engagementId === null || row.engagementId === ctx.engagementId;
}

/** Deny reviewer-tier queries for engagements outside their assignment. */
export function assertEngagementVisible(ledger: TimeBillingLedger, ctx: QueryCtx, resource: string): void {
  if (ctx.engagementId === null || ctx.actor.tier !== 'reviewer') return;
  const assigned = ledger.engagementAssignments.some(
    (a) => a.staffId === ctx.actor.staffId && a.engagementId === ctx.engagementId,
  );
  const own = ledger.timeEntries.some((t) => t.staffId === ctx.actor.staffId && t.engagementId === ctx.engagementId);
  if (!assigned && !own && ctx.target !== ctx.actor.staffId) denyAccess(ledger, ctx.actor, resource, ctx.target);
}

/** List time entries visible to the actor; compensation fields stripped unless permitted. */
export function queryScopedTimeEntries(ledger: TimeBillingLedger, q: ScopedQuery): readonly TimeEntry[] {
  const resource = 'time-entries';
  const ctx = openQuery(ledger, q, resource);
  assertEngagementVisible(ledger, ctx, resource);
  const rows = ledger.timeEntries
    .filter((t) => matchesFilters(t, ctx) && ctx.vis.canSeeRow(t))
    .map((t) => redactUnless(t, ctx.vis.canSeeCompensationOf(t.staffId)));
  logView(ledger, ctx, resource);
  return rows;
}

/** List staff records visible to the actor; cost rates stripped unless permitted. */
export function queryScopedStaff(ledger: TimeBillingLedger, q: ScopedQuery): readonly StaffMember[] {
  const resource = 'staff-records';
  const ctx = openQuery(ledger, q, resource);
  const visibleStaff = new Set(ledger.timeEntries.filter((t) => ctx.vis.canSeeRow(t)).map((t) => t.staffId));
  const rows = ledger.staff
    .filter((s) => ctx.target === null || s.id === ctx.target)
    .filter((s) => ctx.actor.tier === 'privileged' || s.id === ctx.actor.staffId || visibleStaff.has(s.id) || ctx.vis.canSeeCompensationOf(s.id))
    .map((s) => redactUnless(s, ctx.vis.canSeeCompensationOf(s.id)));
  if (ctx.target !== null && rows.length === 0 && ledger.staff.some((s) => s.id === ctx.target)) {
    denyAccess(ledger, ctx.actor, resource, ctx.target);
  }
  logView(ledger, ctx, resource);
  return rows;
}

/** Staff utilization/realization metrics scoped to the actor. */
export function queryScopedStaffMetrics(ledger: TimeBillingLedger, q: ScopedQuery): readonly StaffMetricsRow[] {
  const resource = 'staff-metrics';
  const ctx = openQuery(ledger, q, resource);
  const all = computeStaffMetrics(ledger);
  const visibleStaff = new Set(ledger.timeEntries.filter((t) => ctx.vis.canSeeRow(t)).map((t) => t.staffId));
  const rows = all.filter((m) => {
    if (ctx.target !== null) return m.staffId === ctx.target;
    if (ctx.actor.tier === 'privileged') return true;
    if (ctx.actor.tier === 'self') return m.staffId === ctx.actor.staffId;
    return m.staffId === ctx.actor.staffId || visibleStaff.has(m.staffId);
  });
  logView(ledger, ctx, resource);
  return rows.map((m) => ({ ...m }));
}

/** Firm-wide (or engagement) realization report; non-privileged seats fail closed unless elevated. */
export function queryScopedRealization(ledger: TimeBillingLedger, q: ScopedQuery): SeparatedRealizationReport {
  const resource = 'realization';
  const actor = resolveActor(ledger, q, resource);
  const engagementId = optional(q.engagementId);
  if (!canSeeFirmRealization(ledger, actor, engagementId)) denyAccess(ledger, actor, resource, optional(q.staffId));
  if (engagementId !== null && !ledger.engagements.some((e) => e.id === engagementId)) {
    fail('NOT_FOUND', `Engagement not found: ${engagementId}`);
  }
  const report = computeSeparatedRealization(ledger, engagementId ?? undefined);
  recordAccessEvent(ledger, q.export === true ? 'access:export' : 'access:view', resource, auditContext(actor, null));
  return report;
}

/** Owner review: list pending elevation requests (privileged only). */
export function listElevationRequests(ledger: TimeBillingLedger, ref: ActorRef): readonly TimeBillingLedger['accessElevations'][number][] {
  const actor = resolveActor(ledger, ref, 'access:elevations');
  if (actor.tier !== 'privileged') {
    return ledger.accessElevations.filter((r) => r.requesterSeatId === actor.seatId);
  }
  requirePrivileged(ledger, actor, 'access:elevations');
  return ledger.accessElevations.slice();
}
