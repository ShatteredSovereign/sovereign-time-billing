/**
 * Daily billing-increment rollup (preserves exact rawSeconds for internal cost),
 * strict Approved-Only sovereign-accounting costing handoff, paid-time reconciliation,
 * and owner review-queue summary with deterministic integrity flags.
 */
import {
  assertIsoDate,
  computePercentBps,
  computeTimeAmountCents,
  roundSecondsToIncrementMinutes,
  sumCents,
} from '../core/index.ts';
import { OVERHEAD_ENGAGEMENT_ID } from './codes.ts';
import { isActiveTimelineEntry } from './timeline.ts';
import type { IdleGapPrompt, IntegrityFlag, TimeBillingLedger, TimeEntry } from './types.ts';

/** Daily billing-increment rollup per (localDate, clientId, engagementId, billingCodeId). */
export interface DailyBilledRow {
  readonly localDate: string;
  readonly clientId: string;
  readonly engagementId: string;
  readonly billingCodeId: string | null;
  readonly rawSeconds: number;
  readonly incrementMinutes: number;
  readonly billedAmountCents: number;
  readonly internalCostCents: number;
  readonly entryIds: readonly string[];
}

/** Approved-only costing handoff row for sovereign-accounting. */
export interface AccountingCostingRow {
  readonly entryId: string;
  readonly localDate: string;
  readonly clientId: string;
  readonly engagementId: string;
  readonly staffId: string;
  readonly billingCodeId: string | null;
  readonly workTargetId: string | null;
  readonly crewTag: string | null;
  readonly equipmentTag: string | null;
  readonly rawSeconds: number;
  readonly billedMinutes: number;
  readonly costCents: number;
  readonly amountCents: number;
  readonly isOverhead: boolean;
}

/** Per-staff paid time reconciliation: Client/Job + Internal Overhead = Total Paid Time. */
export interface PaidTimeReconciliationRow {
  readonly staffId: string;
  readonly clientJobSeconds: number;
  readonly overheadSeconds: number;
  readonly totalPaidSeconds: number;
  readonly uncodedOverheadRatioBps: number;
}

/** Review queue item with deterministic owner-visible integrity flags. */
export interface ReviewQueueItem {
  readonly entryId: string;
  readonly staffId: string;
  readonly engagementId: string;
  readonly localDate: string;
  readonly source: TimeEntry['source'];
  readonly reviewState: TimeEntry['reviewState'];
  readonly rawSeconds: number;
  readonly billedMinutes: number;
  readonly needsReview: boolean;
  readonly reviewFlagReason: string | null;
  readonly integrityFlags: readonly IntegrityFlag[];
  readonly idleOverrideSeconds: number;
}

/** Owner review-queue summary (anti-time-theft visibility without bossware). */
export interface ReviewQueueSummary {
  readonly items: readonly ReviewQueueItem[];
  readonly pendingIdlePrompts: readonly IdleGapPrompt[];
  readonly flaggedCount: number;
  readonly paidTimeReconciliation: readonly PaidTimeReconciliationRow[];
}

function isApprovedOrBilled(entry: TimeEntry): boolean {
  return entry.reviewState === 'approved' || entry.reviewState === 'billed';
}

/**
 * Group approved billable entries by (localDate, clientId, engagementId, billingCodeId)
 * and apply the firm billing increment on daily totals while preserving exact rawSeconds cost.
 */
function matchesBillableAsOf(e: TimeEntry, asOfDate: string | undefined): boolean {
  if (!e.billable || !isApprovedOrBilled(e)) return false;
  return asOfDate === undefined || e.localDate <= asOfDate;
}

function groupBillableEntries(ledger: TimeBillingLedger, asOfDate?: string): Map<string, TimeEntry[]> {
  const groups = new Map<string, TimeEntry[]>();
  for (const e of ledger.timeEntries) {
    if (!matchesBillableAsOf(e, asOfDate)) continue;
    const key = `${e.localDate}|${e.clientId}|${e.engagementId}|${e.billingCodeId ?? ''}`;
    const bucket = groups.get(key) ?? [];
    bucket.push(e);
    groups.set(key, bucket);
  }
  return groups;
}

/**
 * Group approved billable entries by (localDate, clientId, engagementId, billingCodeId)
 * and apply the firm billing increment on daily totals while preserving exact rawSeconds cost.
 */
export function computeDailyBilledSummary(ledger: TimeBillingLedger, asOfDate?: string): readonly DailyBilledRow[] {
  if (asOfDate !== undefined) assertIsoDate(asOfDate, 'asOfDate');
  const groups = groupBillableEntries(ledger, asOfDate);
  const inc = ledger.settings.billingIncrementMinutes;
  const rows: DailyBilledRow[] = [];
  for (const entries of groups.values()) {
    const first = entries[0];
    if (first === undefined) continue;
    const rawSeconds = entries.reduce((acc, e) => acc + e.rawSeconds, 0);
    const incrementMinutes = roundSecondsToIncrementMinutes(rawSeconds, inc);
    rows.push({
      localDate: first.localDate, clientId: first.clientId, engagementId: first.engagementId,
      billingCodeId: first.billingCodeId, rawSeconds, incrementMinutes,
      billedAmountCents: computeTimeAmountCents(incrementMinutes, first.rateCentsPerHour),
      internalCostCents: sumCents(entries.map((e) => e.costCents)),
      entryIds: entries.map((e) => e.id),
    });
  }
  return rows;
}

/**
 * Build sovereign-accounting costing handoff strictly from approved/billed entries ONLY.
 * Strictly excludes suggested (passive) and confirmed (unapproved) entries.
 */
export function buildAccountingCostingHandoff(
  ledger: TimeBillingLedger,
  asOfDate: string,
): readonly AccountingCostingRow[] {
  assertIsoDate(asOfDate, 'asOfDate');
  return ledger.timeEntries
    .filter((e) => isApprovedOrBilled(e) && e.localDate <= asOfDate)
    .map((e) => ({
      entryId: e.id,
      localDate: e.localDate,
      clientId: e.clientId,
      engagementId: e.engagementId,
      staffId: e.staffId,
      billingCodeId: e.billingCodeId,
      workTargetId: e.workTargetId,
      crewTag: e.crewTag,
      equipmentTag: e.equipmentTag,
      rawSeconds: e.rawSeconds,
      billedMinutes: e.billedMinutes,
      costCents: e.costCents,
      amountCents: e.amountCents,
      isOverhead: e.engagementId === OVERHEAD_ENGAGEMENT_ID,
    }));
}

/** Compute per-staff paid time reconciliation: Client/Job + Internal Overhead = Total Paid Time. */
function computeStaffReconciliation(
  entries: readonly TimeEntry[],
  staffId: string,
  asOfDate: string | undefined,
): PaidTimeReconciliationRow {
  const matched = entries.filter(
    (e) => e.staffId === staffId && isActiveTimelineEntry(e) && (asOfDate === undefined || e.localDate <= asOfDate),
  );
  const overheadSeconds = matched.filter((e) => e.engagementId === OVERHEAD_ENGAGEMENT_ID).reduce((a, e) => a + e.rawSeconds, 0);
  const clientJobSeconds = matched.filter((e) => e.engagementId !== OVERHEAD_ENGAGEMENT_ID).reduce((a, e) => a + e.rawSeconds, 0);
  const totalPaidSeconds = clientJobSeconds + overheadSeconds;
  return {
    staffId, clientJobSeconds, overheadSeconds, totalPaidSeconds,
    uncodedOverheadRatioBps: computePercentBps(overheadSeconds, totalPaidSeconds),
  };
}

/** Compute per-staff paid time reconciliation: Client/Job + Internal Overhead = Total Paid Time. */
export function computePaidTimeReconciliation(
  ledger: TimeBillingLedger,
  asOfDate?: string,
): readonly PaidTimeReconciliationRow[] {
  if (asOfDate !== undefined) assertIsoDate(asOfDate, 'asOfDate');
  return ledger.staff.map((s) => computeStaffReconciliation(ledger.timeEntries, s.id, asOfDate));
}

/** Build the owner-visible review queue with integrity flags and uncoded overhead ratios. */
export function buildReviewQueueSummary(ledger: TimeBillingLedger): ReviewQueueSummary {
  const items: ReviewQueueItem[] = ledger.timeEntries
    .filter((e) => e.reviewState === 'suggested' || e.reviewState === 'confirmed' || e.needsReview || e.integrityFlags.length > 0)
    .map((e) => ({
      entryId: e.id,
      staffId: e.staffId,
      engagementId: e.engagementId,
      localDate: e.localDate,
      source: e.source,
      reviewState: e.reviewState,
      rawSeconds: e.rawSeconds,
      billedMinutes: e.billedMinutes,
      needsReview: e.needsReview,
      reviewFlagReason: e.reviewFlagReason,
      integrityFlags: e.integrityFlags,
      idleOverrideSeconds: e.idleOverrideSeconds,
    }));
  const pendingIdlePrompts = ledger.pendingIdlePrompts.filter((p) => p.status === 'pending');
  const flaggedCount = items.filter((i) => i.needsReview || i.integrityFlags.length > 0).length;
  return {
    items,
    pendingIdlePrompts,
    flaggedCount,
    paidTimeReconciliation: computePaidTimeReconciliation(ledger),
  };
}
