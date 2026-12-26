/**
 * Deterministic interval slicing, trimming, and blocker subtraction for per-person timelines.
 */
import { randomUUID } from 'node:crypto';
import { computeSecondsAmountCents, computeTimeAmountCents } from '../core/index.ts';
import type { TimeAdjustmentAction, TimeAdjustmentRecord, TimeBillingLedger, TimeEntry } from './types.ts';

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;

/** Epoch millisecond half-open range [startMs, endMs). */
export interface RangeMs {
  readonly startMs: number;
  readonly endMs: number;
}

/** Existing entry trim job. */
export interface TrimJob extends RangeMs {
  readonly index: number;
}

/** Input for recording an append-only immutable time adjustment audit record. */
export interface RecordAdjustmentInput {
  readonly entryId: string;
  readonly action: TimeAdjustmentAction;
  readonly reason: string;
  readonly actorSeatId: string | null;
  readonly before: Readonly<Record<string, unknown>>;
  readonly after: Readonly<Record<string, unknown>>;
}

/** Append an immutable adjustment record to the ledger. */
export function recordTimeAdjustment(
  ledger: TimeBillingLedger,
  input: RecordAdjustmentInput,
): TimeAdjustmentRecord {
  const rec: TimeAdjustmentRecord = {
    id: `adj-${randomUUID().slice(0, 8)}`,
    seq: ledger.timeAdjustments.length + 1,
    timestamp: new Date().toISOString(),
    actorSeatId: input.actorSeatId,
    entryId: input.entryId,
    action: input.action,
    reason: input.reason,
    before: input.before,
    after: input.after,
  };
  ledger.timeAdjustments.push(rec);
  return rec;
}

/** Rebuild a trimmed or split interval slice of an existing TimeEntry with exact rawSeconds math. */
export function buildIntervalSlice(
  base: TimeEntry,
  startMs: number,
  endMs: number,
  overrideId?: string,
): TimeEntry {
  const rawSeconds = Math.max(0, Math.floor((endMs - startMs) / MS_PER_SECOND));
  const minutes = rawSeconds === 0 ? 0 : Math.max(1, Math.round(rawSeconds / SECONDS_PER_MINUTE));
  const billedMinutes = base.billable ? minutes : 0;
  return {
    ...base,
    id: overrideId ?? base.id,
    startedAt: new Date(startMs).toISOString(),
    endedAt: new Date(endMs).toISOString(),
    rawSeconds,
    minutes,
    billedMinutes,
    amountCents: base.billable ? computeTimeAmountCents(billedMinutes, base.rateCentsPerHour) : 0,
    costCents: computeSecondsAmountCents(rawSeconds, base.costRateCentsPerHour),
  };
}

/** Trim or split one lower-priority entry around a higher-priority cut window. */
export function applySingleTrim(
  ledger: TimeBillingLedger,
  job: TrimJob,
  cut: RangeMs,
  actorSeatId: string | null,
): void {
  const existing = ledger.timeEntries[job.index];
  if (existing === undefined) return;
  const before = { startedAt: existing.startedAt, endedAt: existing.endedAt, rawSeconds: existing.rawSeconds };
  const hasLeft = job.startMs < cut.startMs;
  const hasRight = job.endMs > cut.endMs;
  if (!hasLeft && !hasRight) {
    ledger.timeEntries[job.index] = { ...existing, reviewState: 'dismissed' };
    recordTimeAdjustment(ledger, { entryId: existing.id, action: 'timeline_trim', reason: 'Superseded by higher-priority block', actorSeatId, before, after: { reviewState: 'dismissed' } });
    return;
  }
  if (hasLeft && !hasRight) {
    const trimmed = buildIntervalSlice(existing, job.startMs, cut.startMs);
    ledger.timeEntries[job.index] = trimmed;
    recordTimeAdjustment(ledger, { entryId: existing.id, action: 'timeline_trim', reason: 'Right edge trimmed by higher-priority block', actorSeatId, before, after: { endedAt: trimmed.endedAt, rawSeconds: trimmed.rawSeconds } });
    return;
  }
  if (!hasLeft && hasRight) {
    const trimmed = buildIntervalSlice(existing, cut.endMs, job.endMs);
    ledger.timeEntries[job.index] = trimmed;
    recordTimeAdjustment(ledger, { entryId: existing.id, action: 'timeline_trim', reason: 'Left edge trimmed by higher-priority block', actorSeatId, before, after: { startedAt: trimmed.startedAt, rawSeconds: trimmed.rawSeconds } });
    return;
  }
  const left = buildIntervalSlice(existing, job.startMs, cut.startMs);
  const right = buildIntervalSlice(existing, cut.endMs, job.endMs, `te-${randomUUID().slice(0, 8)}`);
  ledger.timeEntries[job.index] = left;
  ledger.timeEntries.push(right);
  recordTimeAdjustment(ledger, { entryId: existing.id, action: 'timeline_trim', reason: 'Split around higher-priority block', actorSeatId, before, after: { leftId: left.id, rightId: right.id } });
}

function subtractOneBlocker(spans: readonly RangeMs[], b: RangeMs): RangeMs[] {
  const next: RangeMs[] = [];
  for (const s of spans) {
    if (b.startMs >= s.endMs || b.endMs <= s.startMs) { next.push(s); continue; }
    if (s.startMs < b.startMs) next.push({ startMs: s.startMs, endMs: b.startMs });
    if (s.endMs > b.endMs) next.push({ startMs: b.endMs, endMs: s.endMs });
  }
  return next;
}

/** Build non-overlapping yielded slices when a lower-priority candidate overlaps higher-priority blocks. */
export function buildYieldedSlices(candidate: TimeEntry, cut: RangeMs, blockers: readonly RangeMs[]): readonly TimeEntry[] {
  let spans: RangeMs[] = [cut];
  for (const b of blockers) spans = subtractOneBlocker(spans, b);
  if (spans.length === 0) {
    return [{ ...candidate, reviewState: 'dismissed', rawSeconds: 0, minutes: 0, billedMinutes: 0, amountCents: 0, costCents: 0 }];
  }
  return spans.map((r, idx) =>
    buildIntervalSlice(candidate, r.startMs, r.endMs, idx === 0 ? candidate.id : `te-${randomUUID().slice(0, 8)}`),
  );
}
