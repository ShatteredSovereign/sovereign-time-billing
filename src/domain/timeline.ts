/**
 * Unified per-person timeline engine:
 * - Zero double-counting per person across manual, timer, and passive sources.
 * - Strict priority: manual (3) > timer (2) > passive (1).
 * - Equal-priority overlaps fail closed.
 */
import { assertIsoTimestamp, fail } from '../core/index.ts';
import {
  applySingleTrim,
  buildIntervalSlice,
  buildYieldedSlices,
  recordTimeAdjustment,
  type RangeMs,
  type RecordAdjustmentInput,
  type TrimJob,
} from './timeline-trim.ts';
import type { TimeBillingLedger, TimeEntry, TimeEntrySource } from './types.ts';

export { buildIntervalSlice, recordTimeAdjustment, type RecordAdjustmentInput };

export const SOURCE_PRIORITY: ReadonlyMap<TimeEntrySource, number> = new Map([
  ['passive', 1],
  ['timer', 2],
  ['manual', 3],
]);

/** Return true if a TimeEntry currently occupies counted wall-clock time on the timeline. */
export function isActiveTimelineEntry(entry: TimeEntry): boolean {
  return entry.reviewState !== 'dismissed' && entry.reviewState !== 'written_off';
}

function getOverlapRange(entry: TimeEntry, staffId: string, candRange: RangeMs): RangeMs | null {
  if (entry.staffId !== staffId || !isActiveTimelineEntry(entry)) return null;
  if (entry.startedAt === null || entry.endedAt === null) return null;
  const startMs = assertIsoTimestamp(entry.startedAt, 'existing startedAt');
  const endMs = assertIsoTimestamp(entry.endedAt, 'existing endedAt');
  return startMs >= candRange.endMs || endMs <= candRange.startMs ? null : { startMs, endMs };
}

function classifyOverlaps(
  ledger: TimeBillingLedger,
  candidate: TimeEntry,
  candRange: RangeMs,
): { readonly trimLower: readonly TrimJob[]; readonly higherBlockers: readonly RangeMs[] } {
  const candPrio = SOURCE_PRIORITY.get(candidate.source) ?? 1;
  const trimLower: TrimJob[] = [];
  const higherBlockers: RangeMs[] = [];
  for (let i = 0; i < ledger.timeEntries.length; i += 1) {
    const entry = ledger.timeEntries[i];
    if (entry === undefined) continue;
    const hit = getOverlapRange(entry, candidate.staffId, candRange);
    if (hit === null) continue;
    const existPrio = SOURCE_PRIORITY.get(entry.source) ?? 1;
    if (existPrio === candPrio) fail('STATE_CONFLICT', `Overlapping ${entry.source} time entry (${entry.id}) for staff ${candidate.staffId}`);
    if (existPrio < candPrio) trimLower.push({ index: i, ...hit });
    else higherBlockers.push(hit);
  }
  return { trimLower, higherBlockers };
}

/**
 * Enforce zero double-counting, bidirectional priority trimming, and daily ceiling.
 * Returns the final TimeEntry slice(s) to insert.
 */
export function enforceTimelineInsert(
  ledger: TimeBillingLedger,
  candidate: TimeEntry,
  actorSeatId: string | null = null,
): readonly TimeEntry[] {
  let toInsert: readonly TimeEntry[] = [candidate];
  if (candidate.startedAt !== null && candidate.endedAt !== null) {
    const cut: RangeMs = { startMs: assertIsoTimestamp(candidate.startedAt, 'startedAt'), endMs: assertIsoTimestamp(candidate.endedAt, 'endedAt') };
    const { trimLower, higherBlockers } = classifyOverlaps(ledger, candidate, cut);
    for (const job of trimLower) applySingleTrim(ledger, job, cut, actorSeatId);
    if (higherBlockers.length > 0) toInsert = buildYieldedSlices(candidate, cut, higherBlockers);
  }
  const addedMins = toInsert.filter(isActiveTimelineEntry).reduce((acc, e) => acc + e.minutes, 0);
  const sameDayMinutes = ledger.timeEntries
    .filter((e) => e.staffId === candidate.staffId && e.localDate === candidate.localDate && isActiveTimelineEntry(e))
    .reduce((acc, e) => acc + e.minutes, 0);
  if (sameDayMinutes + addedMins > ledger.settings.maxDailyManualMinutes) {
    fail('STATE_CONFLICT', `Daily time ceiling (${ledger.settings.maxDailyManualMinutes}m) exceeded for staff ${candidate.staffId} on ${candidate.localDate}`);
  }
  return toInsert;
}
