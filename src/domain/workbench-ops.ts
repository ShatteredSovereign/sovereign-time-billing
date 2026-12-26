/**
 * Owner WIP Billing Workbench operations: Hold/Release WIP deferral,
 * owner time reallocation, and separated realization reporting.
 */
import { assertNonEmptyText, computePercentBps, computeTimeAmountCents, fail, sumCents } from '../core/index.ts';
import { assertSeatPermission, type SuiteContextState } from '../module-contract/index.ts';
import { carveOutTimeEntry } from './adjustments.ts';
import { resolveRateForWork } from './rates.ts';
import { appendAuditEvent } from './store.ts';
import { resolveTargetEngagement, validateActiveCode } from './time-entry.ts';
import { recordTimeAdjustment } from './timeline.ts';
import type { TimeBillingLedger, TimeEntry } from './types.ts';

const MAX_NOTE_LEN = 300;

function findUnbilledEntry(ledger: TimeBillingLedger, id: string): { readonly idx: number; readonly entry: TimeEntry } {
  const idx = ledger.timeEntries.findIndex((e) => e.id === id);
  const entry = idx >= 0 ? ledger.timeEntries[idx] : undefined;
  if (entry === undefined) fail('NOT_FOUND', `Time entry not found: ${id}`);
  if (entry.invoiceId !== null || entry.reviewState === 'billed') {
    fail('STATE_CONFLICT', `Cannot modify billed entry: ${id}`);
  }
  return { idx, entry };
}

/** Defer (hold) or release approved unbilled time entries without writing them off. */
export function setWipHoldState(
  ledger: TimeBillingLedger,
  entryIds: readonly string[],
  held: boolean,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): readonly TimeEntry[] {
  assertSeatPermission(context, 'wip:approve');
  const updated: TimeEntry[] = [];
  for (const id of entryIds) {
    const { idx, entry } = findUnbilledEntry(ledger, id);
    const next: TimeEntry = { ...entry, wipHeld: held };
    ledger.timeEntries[idx] = next;
    recordTimeAdjustment(ledger, {
      entryId: id, action: held ? 'wip_hold' : 'wip_release',
      reason: held ? 'Deferred to later billing cycle' : 'Released WIP hold for invoicing',
      actorSeatId: context.activeSeatId,
      before: { wipHeld: entry.wipHeld ?? false }, after: { wipHeld: held },
    });
    appendAuditEvent(ledger, held ? 'wip:hold' : 'wip:release', context.activeSeatId, id);
    updated.push(next);
  }
  return updated;
}

/** Input for owner time reallocation (full entry or carved slice) to another engagement or Firm Overhead. */
export interface ReallocateTimeInput {
  readonly entryId: string;
  readonly targetEngagementId?: string | null;
  readonly targetBillingCodeId?: string | null;
  readonly cutStartIso?: string;
  readonly cutEndIso?: string;
  readonly description?: string;
  readonly reason: string;
}

function buildReallocatedEntry(ledger: TimeBillingLedger, entry: TimeEntry, input: ReallocateTimeInput): TimeEntry {
  const desc = input.description ?? entry.description;
  const target = resolveTargetEngagement(ledger, input.targetEngagementId, input.targetBillingCodeId);
  const codeBillable = validateActiveCode(ledger, target.billingCodeId, desc);
  const eng = ledger.engagements.find((e) => e.id === target.engagementId);
  if (eng === undefined) fail('NOT_FOUND', `Engagement not found: ${target.engagementId}`);
  const billable = target.isOverhead ? false : (codeBillable ?? entry.billable);
  const rateCents = resolveRateForWork(ledger, {
    staffId: entry.staffId, engagementId: eng.id, asOfDate: entry.localDate, billingCodeId: target.billingCodeId,
  });
  const billedMins = billable ? entry.minutes : 0;
  return {
    ...entry, engagementId: eng.id, clientId: eng.clientId, billingCodeId: target.billingCodeId,
    billable, rateCentsPerHour: rateCents, billedMinutes: billedMins,
    amountCents: billable ? computeTimeAmountCents(billedMins, rateCents) : 0, description: desc,
  };
}

/** Reallocate an unbilled entry (or carved portion) to another engagement or Firm Overhead. */
export function reallocateTimeEntry(
  ledger: TimeBillingLedger,
  input: ReallocateTimeInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): TimeEntry {
  assertSeatPermission(context, 'wip:approve');
  const reason = assertNonEmptyText(input.reason, 'reallocation reason', MAX_NOTE_LEN);
  if (input.cutStartIso !== undefined && input.cutEndIso !== undefined) {
    return carveOutTimeEntry(ledger, {
      entryId: input.entryId, cutStartIso: input.cutStartIso, cutEndIso: input.cutEndIso,
      targetEngagementId: input.targetEngagementId ?? null, targetBillingCodeId: input.targetBillingCodeId ?? null,
      description: input.description ?? 'Reallocated time', reason, seatId: context.activeSeatId,
    }).carved;
  }
  const { idx, entry } = findUnbilledEntry(ledger, input.entryId);
  const next = buildReallocatedEntry(ledger, entry, input);
  ledger.timeEntries[idx] = next;
  recordTimeAdjustment(ledger, {
    entryId: entry.id, action: 'reassign', reason, actorSeatId: context.activeSeatId,
    before: { engagementId: entry.engagementId, rawSeconds: entry.rawSeconds },
    after: { engagementId: next.engagementId, rawSeconds: next.rawSeconds },
  });
  appendAuditEvent(ledger, 'workbench:reallocate', context.activeSeatId, entry.id);
  return next;
}

/** Realization report strictly separating internal WIP efficiency from commercial client discounts. */
export interface SeparatedRealizationReport {
  readonly engagementId: string | null;
  readonly standardWipCents: number;
  readonly wipEfficiencyAdjustmentCents: number;
  readonly clientDiscountCents: number;
  readonly netBilledCents: number;
  readonly staffEfficiencyRealizationBps: number;
  readonly netCommercialRealizationBps: number;
}

/** Compute realization distinguishing staff WIP efficiency write-downs from commercial client discounts. */
function isCountedWipEntry(t: TimeEntry, engagementId: string | undefined): boolean {
  if (engagementId !== undefined && t.engagementId !== engagementId) return false;
  if (!t.billable || t.wipHeld === true) return false;
  return t.reviewState === 'approved' || t.reviewState === 'billed';
}

/** Compute realization distinguishing staff WIP efficiency write-downs from commercial client discounts. */
export function computeSeparatedRealization(
  ledger: TimeBillingLedger,
  engagementId?: string,
): SeparatedRealizationReport {
  const matchEng = (id: string): boolean => engagementId === undefined || id === engagementId;
  const standardWipCents = sumCents(
    ledger.timeEntries.filter((t) => isCountedWipEntry(t, engagementId)).map((t) => t.amountCents),
  );
  const wipEfficiencyAdjustmentCents = sumCents(
    ledger.wipAdjustments.filter((a) => matchEng(a.engagementId) && a.status === 'approved').map((a) => a.deltaCents),
  );
  const clientDiscountCents = sumCents(
    ledger.invoices.filter((i) => matchEng(i.engagementId) && i.status !== 'void').map((i) => i.discountCents ?? 0),
  );
  const efficiencyBilled = standardWipCents + wipEfficiencyAdjustmentCents;
  const netBilledCents = efficiencyBilled - clientDiscountCents;
  return {
    engagementId: engagementId ?? null,
    standardWipCents,
    wipEfficiencyAdjustmentCents,
    clientDiscountCents,
    netBilledCents,
    staffEfficiencyRealizationBps: computePercentBps(efficiencyBilled, standardWipCents),
    netCommercialRealizationBps: computePercentBps(netBilledCents, standardWipCents),
  };
}
