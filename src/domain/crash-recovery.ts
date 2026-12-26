/**
 * Disk-journaled crash recovery: closes active timers and passive sessions at their last
 * persisted heartbeat (tolerating a torn trailing JSONL line after sudden power loss).
 */
import { existsSync } from 'node:fs';
import { assertInsideRoot, ensureSafeDir, fail, readBoundedUtf8 } from '../core/index.ts';
import { stopPassiveSession } from './capture.ts';
import { stopTimer } from './time-expense.ts';
import { recordTimeAdjustment } from './timeline.ts';
import type { IntegrityFlag, TimeBillingLedger, TimeEntry } from './types.ts';

export const HEARTBEAT_JOURNAL = 'heartbeat.journal';

function parseJournalLine(line: string): { readonly staffId: string; readonly atIso: string } | null {
  const trimmed = line.trim();
  if (trimmed.length === 0) return null;
  try {
    const parsed = JSON.parse(trimmed) as { staffId?: unknown; atIso?: unknown };
    if (typeof parsed.staffId === 'string' && typeof parsed.atIso === 'string') {
      return { staffId: parsed.staffId, atIso: parsed.atIso };
    }
    return null;
  } catch {
    // intentional-fallback: tolerate torn trailing JSONL heartbeat line after sudden power loss
    return null;
  }
}

function readLatestJournalHeartbeats(dataDir: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  const journalPath = assertInsideRoot(ensureSafeDir(dataDir), HEARTBEAT_JOURNAL);
  if (!existsSync(journalPath)) return map;
  for (const line of readBoundedUtf8(journalPath).split('\n')) {
    const hit = parseJournalLine(line);
    if (hit !== null) map.set(hit.staffId, hit.atIso);
  }
  return map;
}

function markCrashRecovered(ledger: TimeBillingLedger, entryId: string, seatId: string | null): TimeEntry {
  const idx = ledger.timeEntries.findIndex((e) => e.id === entryId);
  const entry = idx >= 0 ? ledger.timeEntries[idx] : undefined;
  if (entry === undefined) fail('NOT_FOUND', `Recovered entry not found: ${entryId}`);
  const flags: IntegrityFlag[] = entry.integrityFlags.includes('crash_recovered')
    ? [...entry.integrityFlags]
    : [...entry.integrityFlags, 'crash_recovered'];
  const updated: TimeEntry = {
    ...entry, reviewState: 'suggested', needsReview: true, reviewFlagReason: 'crash_recovered', integrityFlags: flags,
  };
  ledger.timeEntries[idx] = updated;
  recordTimeAdjustment(ledger, {
    entryId, action: 'crash_recover', reason: 'Closed at last persisted heartbeat on crash recovery',
    actorSeatId: seatId, before: { reviewState: entry.reviewState }, after: { reviewState: 'suggested' },
  });
  return updated;
}

/** Close all active timers and passive sessions at their last journaled heartbeat after a crash. */
export function recoverCrashedSessions(
  ledger: TimeBillingLedger,
  dataDir?: string,
  seatId?: string | null,
): readonly TimeEntry[] {
  const journal = dataDir !== undefined ? readLatestJournalHeartbeats(dataDir) : new Map<string, string>();
  const recovered: TimeEntry[] = [];
  for (const timer of [...ledger.activeTimers]) {
    const closed = stopTimer(ledger, timer.staffId, journal.get(timer.staffId) ?? timer.lastHeartbeatAt, seatId);
    recovered.push(markCrashRecovered(ledger, closed.id, seatId ?? null));
  }
  for (const passive of [...ledger.passiveSessions]) {
    const closed = stopPassiveSession(ledger, passive.staffId, journal.get(passive.staffId) ?? passive.lastHeartbeatAt, seatId);
    recovered.push(markCrashRecovered(ledger, closed.id, seatId ?? null));
  }
  return recovered;
}
