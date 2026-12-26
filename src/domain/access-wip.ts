/**
 * Actor-scoped WIP views. Self-only seats see only their own unbilled contribution;
 * reviewer-tier seats never receive cost fields.
 */
import { fail } from '../core/index.ts';
import { assertEngagementVisible, logView, openQuery, type QueryCtx, type ScopedQuery } from './access-control.ts';
import { getEngagementWip } from './wip.ts';
import type { TimeBillingLedger, TimeEntry } from './types.ts';

/** Data contract for a scoped WIP row (cost fields only present when compensation is visible). */
export interface ScopedWipRow {
  readonly engagementId: string;
  readonly unbilledMinutes: number;
  readonly unbilledTimeCents: number;
  readonly unbilledExpenseCents: number;
  readonly approvedAdjustmentCents: number;
  readonly netUnbilledWipCents: number;
  readonly unbilledCostCents?: number;
}

function isUnbilled(t: TimeEntry): boolean {
  return t.invoiceId === null;
}

function wipRowFor(ledger: TimeBillingLedger, engagementId: string, ctx: QueryCtx): ScopedWipRow {
  const full = getEngagementWip(ledger, engagementId);
  const entries = ledger.timeEntries.filter((t) => t.engagementId === engagementId && isUnbilled(t));
  const visible = entries.filter((t) => ctx.vis.canSeeRow(t) && (ctx.target === null || t.staffId === ctx.target));
  const partial = visible.length !== entries.length || ctx.actor.tier !== 'privileged';
  const row: ScopedWipRow = partial
    ? {
        engagementId,
        unbilledMinutes: visible.reduce((acc, t) => acc + t.minutes, 0),
        unbilledTimeCents: visible.reduce((acc, t) => acc + t.amountCents, 0),
        unbilledExpenseCents: 0,
        approvedAdjustmentCents: 0,
        netUnbilledWipCents: visible.reduce((acc, t) => acc + t.amountCents, 0),
      }
    : {
        engagementId,
        unbilledMinutes: entries.reduce((acc, t) => acc + t.minutes, 0),
        unbilledTimeCents: full.unbilledTimeCents,
        unbilledExpenseCents: full.unbilledExpenseCents,
        approvedAdjustmentCents: full.approvedAdjustmentCents,
        netUnbilledWipCents: full.netUnbilledWipCents,
      };
  if (!compensationVisibleForWip(ctx, visible)) return row;
  return { ...row, unbilledCostCents: visible.reduce((acc, t) => acc + t.costCents, 0) };
}

function compensationVisibleForWip(ctx: QueryCtx, visible: readonly TimeEntry[]): boolean {
  if (ctx.actor.tier === 'privileged') return true;
  if (visible.length === 0) return ctx.vis.canSeeCompensationOf(ctx.actor.staffId);
  return visible.every((t) => ctx.vis.canSeeCompensationOf(t.staffId));
}

function visibleEngagementIds(ledger: TimeBillingLedger, ctx: QueryCtx): string[] {
  if (ctx.engagementId !== null) {
    if (!ledger.engagements.some((e) => e.id === ctx.engagementId)) fail('NOT_FOUND', `Engagement not found: ${ctx.engagementId}`);
    return [ctx.engagementId];
  }
  const ids = new Set<string>();
  for (const t of ledger.timeEntries) if (ctx.vis.canSeeRow(t)) ids.add(t.engagementId);
  if (ctx.actor.tier === 'privileged') for (const e of ledger.engagements) ids.add(e.id);
  return [...ids].sort();
}

/** WIP rows scoped to the actor; self-only seats see only their own unbilled contribution. */
export function queryScopedWip(ledger: TimeBillingLedger, q: ScopedQuery): readonly ScopedWipRow[] {
  const resource = 'wip';
  const ctx = openQuery(ledger, q, resource);
  assertEngagementVisible(ledger, ctx, resource);
  const rows = visibleEngagementIds(ledger, ctx).map((id) => wipRowFor(ledger, id, ctx));
  logView(ledger, ctx, resource);
  return rows;
}

