/**
 * Unbilled WIP ledger, write-up / write-down adjustments with partner approval,
 * staff realization & utilization reports, and client profitability rollups.
 */
import { randomUUID } from 'node:crypto';
import {
  assertCents,
  assertInSet,
  assertIsoDate,
  assertNonEmptyText,
  computePercentBps,
  fail,
  sumCents,
} from '../core/index.ts';
import {
  assertSeatPermission,
  assertSegregationOfDuties,
  type SuiteContextState,
} from '../module-contract/index.ts';
import { appendAuditEvent } from './store.ts';
import type { TimeBillingLedger, WipAdjustment, WipAdjustmentReason } from './types.ts';

const MAX_WIP_MEMO_LEN = 400;

const WIP_REASONS: ReadonlySet<WipAdjustmentReason> = new Set([
  'scope-creep',
  'efficiency',
  'client-goodwill',
  'fixed-fee-cap',
  'billing-error',
  'partner-discretion',
]);

/** Data contract for ProposeWipAdjustmentInput. */
export interface ProposeWipAdjustmentInput {
  readonly engagementId: string;
  readonly date: string;
  readonly deltaCents: number;
  readonly reason: WipAdjustmentReason;
  readonly memo: string;
}

/** Propose a WIP write-up (positive delta) or write-down (negative delta) for partner approval. */
export function proposeWipAdjustment(
  ledger: TimeBillingLedger,
  input: ProposeWipAdjustmentInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): WipAdjustment {
  assertSeatPermission(context, 'wip:adjust');
  const engagement = ledger.engagements.find((e) => e.id === input.engagementId);
  if (engagement === undefined) {
    fail('NOT_FOUND', `Engagement not found: ${input.engagementId}`);
  }
  const delta = assertCents(input.deltaCents, 'deltaCents');
  if (delta === 0) {
    fail('INVALID_INPUT', 'WIP adjustment deltaCents cannot be zero');
  }
  const adjustment: WipAdjustment = {
    id: `wip-${randomUUID().slice(0, 8)}`,
    engagementId: engagement.id,
    clientId: engagement.clientId,
    date: assertIsoDate(input.date, 'adjustment date'),
    deltaCents: delta,
    reason: assertInSet(input.reason, WIP_REASONS, 'WIP adjustment reason'),
    memo: assertNonEmptyText(input.memo, 'WIP adjustment memo', MAX_WIP_MEMO_LEN),
    status: 'pending',
    createdBySeatId: context.activeSeatId,
    approvedBySeatId: null,
    invoiceId: null,
  };
  ledger.wipAdjustments.push(adjustment);
  appendAuditEvent(ledger, 'wip:propose', context.activeSeatId, adjustment.id);
  return adjustment;
}

/** Approve or reject a pending WIP adjustment (enforces RBAC + segregation of duties). */
export function decideWipAdjustment(
  ledger: TimeBillingLedger,
  adjustmentId: string,
  decision: 'approved' | 'rejected',
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): WipAdjustment {
  assertSeatPermission(context, 'wip:approve');
  const idx = ledger.wipAdjustments.findIndex((a) => a.id === adjustmentId);
  const existing = idx >= 0 ? ledger.wipAdjustments[idx] : undefined;
  if (existing === undefined) {
    fail('NOT_FOUND', `WIP adjustment not found: ${adjustmentId}`);
  }
  if (existing.status !== 'pending') {
    fail('STATE_CONFLICT', `WIP adjustment ${adjustmentId} is already ${existing.status}`);
  }
  assertSegregationOfDuties(context, existing.createdBySeatId, 'WIP adjustment');
  const updated: WipAdjustment = {
    ...existing,
    status: decision,
    approvedBySeatId: context.activeSeatId,
  };
  ledger.wipAdjustments[idx] = updated;
  appendAuditEvent(ledger, `wip:${decision}`, context.activeSeatId, adjustmentId);
  return updated;
}

/** Data contract for EngagementWipSummary. */
export interface EngagementWipSummary {
  readonly engagementId: string;
  readonly clientId: string;
  readonly unbilledTimeCents: number;
  readonly unbilledExpenseCents: number;
  readonly approvedAdjustmentCents: number;
  readonly pendingAdjustmentCents: number;
  readonly netUnbilledWipCents: number;
}

/** Compute unbilled WIP summary for one engagement. */
export function getEngagementWip(ledger: TimeBillingLedger, engagementId: string): EngagementWipSummary {
  const engagement = ledger.engagements.find((e) => e.id === engagementId);
  if (engagement === undefined) {
    fail('NOT_FOUND', `Engagement not found: ${engagementId}`);
  }
  const timeCents = sumCents(
    ledger.timeEntries
      .filter((t) => t.engagementId === engagementId && t.billable && t.invoiceId === null)
      .map((t) => t.amountCents),
  );
  const expCents = sumCents(
    ledger.expenses
      .filter((e) => e.engagementId === engagementId && e.billable && e.invoiceId === null)
      .map((e) => e.amountCents),
  );
  const adjs = ledger.wipAdjustments.filter((a) => a.engagementId === engagementId && a.invoiceId === null);
  const approvedAdj = sumCents(adjs.filter((a) => a.status === 'approved').map((a) => a.deltaCents));
  const pendingAdj = sumCents(adjs.filter((a) => a.status === 'pending').map((a) => a.deltaCents));
  return {
    engagementId,
    clientId: engagement.clientId,
    unbilledTimeCents: timeCents,
    unbilledExpenseCents: expCents,
    approvedAdjustmentCents: approvedAdj,
    pendingAdjustmentCents: pendingAdj,
    netUnbilledWipCents: timeCents + expCents + approvedAdj,
  };
}

/** Data contract for StaffMetricsRow. */
export interface StaffMetricsRow {
  readonly staffId: string;
  readonly staffName: string;
  readonly billableMinutes: number;
  readonly nonBillableMinutes: number;
  readonly targetMinutes: number;
  readonly standardValueCents: number;
  readonly billedValueCents: number;
  /** Utilization in basis points (billableMinutes / targetMinutes * 10000). */
  readonly utilizationBps: number;
  /** Realization in basis points (billedValueCents / standardValueCents * 10000). */
  readonly realizationBps: number;
}

function summarizeStaffRow(ledger: TimeBillingLedger, staffId: string, staffName: string, targetMinutes: number): StaffMetricsRow {
  const entries = ledger.timeEntries.filter((t) => t.staffId === staffId);
  const billable = entries.filter((e) => e.billable);
  const billableMinutes = sumCents(billable.map((e) => e.minutes));
  const nonBillableMinutes = sumCents(entries.filter((e) => !e.billable).map((e) => e.minutes));
  const standardValueCents = sumCents(billable.map((e) => e.amountCents));
  const billedValueCents = sumCents(billable.filter((e) => e.invoiceId !== null).map((e) => e.amountCents));
  return {
    staffId,
    staffName,
    billableMinutes,
    nonBillableMinutes,
    targetMinutes,
    standardValueCents,
    billedValueCents,
    utilizationBps: computePercentBps(billableMinutes, targetMinutes),
    realizationBps: computePercentBps(billedValueCents, standardValueCents),
  };
}

/** Compute staff utilization % and realization % metrics across the ledger. */
export function computeStaffMetrics(ledger: TimeBillingLedger): readonly StaffMetricsRow[] {
  return ledger.staff.map((m) => summarizeStaffRow(ledger, m.id, m.name, m.targetBillableMinutesPerMonth));
}

/** Data contract for ClientProfitabilityRow. */
export interface ClientProfitabilityRow {
  readonly clientId: string;
  readonly clientName: string;
  readonly billedRevenueCents: number;
  readonly staffCostCents: number;
  readonly expenseCostCents: number;
  readonly grossMarginCents: number;
  readonly marginBps: number;
}

/** Compute client profitability rollups (net billed revenue minus staff cost and expenses). */
export function computeClientProfitability(ledger: TimeBillingLedger): readonly ClientProfitabilityRow[] {
  return ledger.clients.map((client) => {
    const activeInvs = ledger.invoices.filter((i) => i.clientId === client.id && i.status !== 'void');
    const billedRevenueCents = sumCents(activeInvs.map((i) => i.subtotalCents - i.creditCents));
    const staffCostCents = sumCents(
      ledger.timeEntries.filter((t) => t.clientId === client.id).map((t) => t.costCents),
    );
    const expenseCostCents = sumCents(
      ledger.expenses.filter((e) => e.clientId === client.id && !e.billable).map((e) => e.amountCents),
    );
    const grossMarginCents = billedRevenueCents - staffCostCents - expenseCostCents;
    return {
      clientId: client.id,
      clientName: client.name,
      billedRevenueCents,
      staffCostCents,
      expenseCostCents,
      grossMarginCents,
      marginBps: computePercentBps(grossMarginCents, billedRevenueCents),
    };
  });
}
