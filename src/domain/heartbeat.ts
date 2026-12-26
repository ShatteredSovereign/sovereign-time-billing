/**
 * Silent in-app activity heartbeat, return-only idle prompts (zero nag popups, zero spyware),
 * and disk-journaled crash recovery (FM-006).
 */
import { randomUUID } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import {
  assertInSet,
  assertInsideRoot,
  assertIsoTimestamp,
  assertNonEmptyText,
  computeElapsedRawSeconds,
  ensureSafeDir,
  fail,
  toLocalDateInZone,
} from '../core/index.ts';
import { ensureInternalOverhead } from './codes.ts';
import { HEARTBEAT_JOURNAL, recoverCrashedSessions } from './crash-recovery.ts';
export { recoverCrashedSessions };
import { appendAuditEvent } from './store.ts';
import { addTimeEntry } from './time-entry.ts';
import { recordTimeAdjustment } from './timeline.ts';
import type {
  IdleGapPrompt,
  IdleResolutionAction,
  TimeBillingLedger,
  TimeEntry,
} from './types.ts';

const IDLE_ACTIONS: ReadonlySet<IdleResolutionAction> = new Set([
  'keep', 'reassign', 'move_to_overhead', 'trim_discard',
]);
const MAX_REASON_LEN = 300;

/** Data contract for RecordActivityHeartbeatInput. */
export interface RecordActivityHeartbeatInput {
  readonly staffId: string;
  readonly atIso?: string;
  readonly dataDir?: string;
}

function appendJournalLine(dataDir: string, staffId: string, kind: 'timer' | 'passive', atIso: string): void {
  const safeDir = ensureSafeDir(dataDir);
  const journalPath = assertInsideRoot(safeDir, HEARTBEAT_JOURNAL);
  appendFileSync(journalPath, `${JSON.stringify({ staffId, kind, atIso })}\n`, { encoding: 'utf8', mode: 0o600 });
}

interface SessionMeta {
  readonly kind: 'timer' | 'passive';
  readonly prevIso: string;
  readonly engagementId: string;
  readonly timeZone: string;
}

function touchActiveSession(ledger: TimeBillingLedger, staffId: string, atIso: string): SessionMeta {
  const tIdx = ledger.activeTimers.findIndex((t) => t.staffId === staffId);
  const timer = tIdx >= 0 ? ledger.activeTimers[tIdx] : undefined;
  if (timer !== undefined) {
    ledger.activeTimers[tIdx] = { ...timer, lastHeartbeatAt: atIso };
    return { kind: 'timer', prevIso: timer.lastHeartbeatAt, engagementId: timer.engagementId, timeZone: timer.timeZone };
  }
  const pIdx = ledger.passiveSessions.findIndex((p) => p.staffId === staffId);
  const passive = pIdx >= 0 ? ledger.passiveSessions[pIdx] : undefined;
  if (passive === undefined) fail('NOT_FOUND', `No active timer or passive session for staff: ${staffId}`);
  ledger.passiveSessions[pIdx] = { ...passive, lastHeartbeatAt: atIso };
  return { kind: 'passive', prevIso: passive.lastHeartbeatAt, engagementId: passive.engagementId, timeZone: passive.timeZone };
}

/**
 * Record a silent in-app interaction heartbeat (click/scroll/edit inside Sovereign Suite).
 * Resets idle clock silently within threshold; records a return-only IdleGapPrompt
 * when returning after idleThresholdSeconds (zero mid-idle nag popups, zero surveillance).
 */
export function recordActivityHeartbeat(
  ledger: TimeBillingLedger,
  input: RecordActivityHeartbeatInput,
): { readonly idlePrompt: IdleGapPrompt | null } {
  const atIso = input.atIso ?? new Date().toISOString();
  assertIsoTimestamp(atIso, 'atIso');
  const meta = touchActiveSession(ledger, input.staffId, atIso);
  if (input.dataDir !== undefined) appendJournalLine(input.dataDir, input.staffId, meta.kind, atIso);
  const gapSeconds = computeElapsedRawSeconds(meta.prevIso, atIso);
  if (gapSeconds <= ledger.settings.idleThresholdSeconds) return { idlePrompt: null };
  const prompt: IdleGapPrompt = {
    id: `idle-${randomUUID().slice(0, 8)}`,
    staffId: input.staffId,
    sessionKind: meta.kind,
    engagementId: meta.engagementId,
    idleStartedAt: meta.prevIso,
    returnedAt: atIso,
    idleSeconds: gapSeconds,
    timeZone: meta.timeZone,
    status: 'pending',
    resolution: null,
  };
  ledger.pendingIdlePrompts.push(prompt);
  return { idlePrompt: prompt };
}

/** Data contract for ResolveIdleGapInput. */
export interface ResolveIdleGapInput {
  readonly promptId: string;
  readonly action: IdleResolutionAction;
  readonly targetEngagementId?: string | null;
  readonly description?: string;
  readonly reason?: string;
  readonly seatId?: string | null;
}

function attachIdleOverrideToSession(ledger: TimeBillingLedger, staffId: string, idleSeconds: number): void {
  const tIdx = ledger.activeTimers.findIndex((t) => t.staffId === staffId);
  const timer = tIdx >= 0 ? ledger.activeTimers[tIdx] : undefined;
  if (timer !== undefined) ledger.activeTimers[tIdx] = { ...timer, idleOverrideSeconds: timer.idleOverrideSeconds + idleSeconds };
  const pIdx = ledger.passiveSessions.findIndex((p) => p.staffId === staffId);
  const passive = pIdx >= 0 ? ledger.passiveSessions[pIdx] : undefined;
  if (passive !== undefined) ledger.passiveSessions[pIdx] = { ...passive, idleOverrideSeconds: passive.idleOverrideSeconds + idleSeconds };
}

function resolveIdleTarget(ledger: TimeBillingLedger, input: ResolveIdleGapInput): {
  readonly engId: string | null; readonly codeId: string | null; readonly desc: string; readonly forceNonBillable: boolean;
} {
  if (input.action === 'move_to_overhead') {
    const ov = ensureInternalOverhead(ledger);
    return { engId: ov.engagementId, codeId: ov.billingCodeId, desc: input.description ?? 'Internal overhead (idle gap)', forceNonBillable: true };
  }
  return { engId: input.targetEngagementId ?? null, codeId: null, desc: input.description ?? 'Reassigned idle gap', forceNonBillable: false };
}

function createIdleReassignedEntry(ledger: TimeBillingLedger, prompt: IdleGapPrompt, input: ResolveIdleGapInput): TimeEntry {
  const t = resolveIdleTarget(ledger, input);
  return addTimeEntry(ledger, {
    staffId: prompt.staffId, engagementId: t.engId, billingCodeId: t.codeId,
    date: toLocalDateInZone(prompt.returnedAt, prompt.timeZone), timeZone: prompt.timeZone,
    startedAt: prompt.idleStartedAt, endedAt: prompt.returnedAt, rawSeconds: prompt.idleSeconds,
    source: 'manual', reviewState: 'confirmed', ...(t.forceNonBillable ? { billable: false } : {}),
    description: t.desc, seatId: input.seatId ?? null,
  });
}

function applyIdleAction(ledger: TimeBillingLedger, prompt: IdleGapPrompt, input: ResolveIdleGapInput, action: IdleResolutionAction): TimeEntry | null {
  if (action === 'keep') { attachIdleOverrideToSession(ledger, prompt.staffId, prompt.idleSeconds); return null; }
  if (action === 'reassign' || action === 'move_to_overhead') return createIdleReassignedEntry(ledger, prompt, { ...input, action });
  return null;
}

function findPendingPrompt(ledger: TimeBillingLedger, promptId: string): { readonly idx: number; readonly prompt: IdleGapPrompt } {
  const idx = ledger.pendingIdlePrompts.findIndex((p) => p.id === promptId);
  const prompt = idx >= 0 ? ledger.pendingIdlePrompts[idx] : undefined;
  if (prompt === undefined) fail('NOT_FOUND', `Idle prompt not found: ${promptId}`);
  if (prompt.status !== 'pending') fail('STATE_CONFLICT', `Idle prompt already resolved: ${promptId}`);
  return { idx, prompt };
}

/** Resolve a return-only idle prompt: keep (flags idle_overridden), reassign, move_to_overhead, or trim_discard. */
export function resolveIdleGap(
  ledger: TimeBillingLedger,
  input: ResolveIdleGapInput,
): { readonly prompt: IdleGapPrompt; readonly createdEntry: TimeEntry | null } {
  const { idx, prompt } = findPendingPrompt(ledger, input.promptId);
  const action = assertInSet(input.action, IDLE_ACTIONS, 'idle resolution action');
  const reason = assertNonEmptyText(input.reason ?? `Idle resolved via ${action}`, 'reason', MAX_REASON_LEN);
  const createdEntry = applyIdleAction(ledger, prompt, input, action);
  const resolved: IdleGapPrompt = { ...prompt, status: 'resolved', resolution: action };
  ledger.pendingIdlePrompts[idx] = resolved;
  const refId = createdEntry !== null ? createdEntry.id : prompt.id;
  recordTimeAdjustment(ledger, {
    entryId: refId, action: 'idle_resolve', reason, actorSeatId: input.seatId ?? null,
    before: { idleSeconds: prompt.idleSeconds, engagementId: prompt.engagementId },
    after: { action, createdEntryId: createdEntry !== null ? createdEntry.id : null },
  });
  appendAuditEvent(ledger, `idle:${action}`, input.seatId ?? null, prompt.id);
  return { prompt: resolved, createdEntry };
}

