/**
 * Passive client-file focus sessions (zero bossware — in-app only, always lands as suggested)
 * and 1-click Interrupt / Switch + Resume workflow.
 */
import { randomUUID } from 'node:crypto';
import {
  assertIanaTimeZone,
  assertInSet,
  assertIsoTimestamp,
  assertNonEmptyText,
  computeElapsedRawSeconds,
  fail,
  toLocalDateInZone,
} from '../core/index.ts';
import { addTimeEntry, resolveTargetEngagement, validateActiveCode } from './time-entry.ts';
import { startTimer, stopTimer } from './time-expense.ts';
import type {
  ActiveTimer,
  IntegrityFlag,
  InterruptedSession,
  PassiveSession,
  TimeBillingLedger,
  TimeEntry,
  WorkLocation,
} from './types.ts';

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MAX_DESC_LEN = 400;
const WORK_LOCATIONS: ReadonlySet<WorkLocation> = new Set(['office', 'field', 'shop', 'travel']);

/** Data contract for StartPassiveSessionInput. */
export interface StartPassiveSessionInput {
  readonly staffId: string;
  readonly engagementId?: string | null;
  readonly description: string;
  readonly startedAt?: string;
  readonly timeZone?: string;
  readonly billingCodeId?: string | null;
  readonly workTargetId?: string | null;
  readonly workLocation?: WorkLocation | null;
}

/** Start passive focus capture when a staff member opens a client file or job inside Sovereign Suite. */
export function startPassiveSession(ledger: TimeBillingLedger, input: StartPassiveSessionInput): PassiveSession {
  if (!ledger.staff.some((s) => s.id === input.staffId)) fail('NOT_FOUND', `Staff member not found: ${input.staffId}`);
  if (ledger.passiveSessions.some((p) => p.staffId === input.staffId)) fail('STATE_CONFLICT', `Passive session already open for staff: ${input.staffId}`);
  const desc = assertNonEmptyText(input.description, 'passive description', MAX_DESC_LEN);
  const target = resolveTargetEngagement(ledger, input.engagementId, input.billingCodeId);
  validateActiveCode(ledger, target.billingCodeId, desc);
  const startedAt = input.startedAt ?? new Date().toISOString();
  assertIsoTimestamp(startedAt, 'startedAt');
  const loc = input.workLocation !== undefined && input.workLocation !== null
    ? assertInSet(input.workLocation, WORK_LOCATIONS, 'workLocation')
    : null;
  const session: PassiveSession = {
    id: `ps-${randomUUID().slice(0, 8)}`, staffId: input.staffId, engagementId: target.engagementId,
    billingCodeId: target.billingCodeId, description: desc, startedAt, lastHeartbeatAt: startedAt,
    timeZone: assertIanaTimeZone(input.timeZone ?? ledger.settings.timeZone), paused: false,
    workTargetId: input.workTargetId ?? null, workLocation: loc, idleOverrideSeconds: 0,
  };
  ledger.passiveSessions.push(session);
  return session;
}

function collectPassiveFlags(capped: boolean, subThreshold: boolean, idleOverrideSeconds: number): IntegrityFlag[] {
  const flags: IntegrityFlag[] = [];
  if (capped) flags.push('overnight_cap_hit');
  if (subThreshold) flags.push('sub_threshold_noise');
  if (idleOverrideSeconds > 0) flags.push('idle_overridden');
  return flags;
}

function buildPassiveBounds(ledger: TimeBillingLedger, session: PassiveSession, stopIso: string): {
  readonly effectiveSeconds: number; readonly effectiveEndIso: string; readonly minutes: number;
  readonly needsReview: boolean; readonly flagReason: string | null; readonly flags: IntegrityFlag[];
  readonly subThreshold: boolean;
} {
  const rawElapsed = computeElapsedRawSeconds(session.startedAt, stopIso);
  const capped = rawElapsed > ledger.settings.maxSessionSeconds;
  const subThreshold = rawElapsed < ledger.settings.minCaptureSeconds;
  const effectiveSeconds = capped ? ledger.settings.maxSessionSeconds : rawElapsed;
  const effectiveEndIso = capped ? new Date(assertIsoTimestamp(session.startedAt, 'startedAt') + effectiveSeconds * MS_PER_SECOND).toISOString() : stopIso;
  const flagReason = capped ? 'runaway_timer_capped' : (subThreshold ? 'sub_threshold_noise' : null);
  const minutes = subThreshold ? 0 : Math.max(1, Math.round(effectiveSeconds / SECONDS_PER_MINUTE));
  return { effectiveSeconds, effectiveEndIso, minutes, needsReview: capped || subThreshold, flagReason, flags: collectPassiveFlags(capped, subThreshold, session.idleOverrideSeconds), subThreshold };
}

/** Close a passive focus session into a suggested TimeEntry (never auto-billed). */
export function stopPassiveSession(
  ledger: TimeBillingLedger,
  staffId: string,
  stoppedAtIso?: string,
  seatId?: string | null,
): TimeEntry {
  const idx = ledger.passiveSessions.findIndex((p) => p.staffId === staffId);
  const session = idx >= 0 ? ledger.passiveSessions[idx] : undefined;
  if (session === undefined) fail('NOT_FOUND', `No active passive session for staff: ${staffId}`);
  const b = buildPassiveBounds(ledger, session, stoppedAtIso ?? new Date().toISOString());
  ledger.passiveSessions.splice(idx, 1);
  return addTimeEntry(ledger, {
    staffId: session.staffId, engagementId: session.engagementId,
    date: toLocalDateInZone(b.effectiveEndIso, session.timeZone), timeZone: session.timeZone,
    startedAt: session.startedAt, endedAt: b.effectiveEndIso, rawSeconds: b.effectiveSeconds,
    minutes: b.minutes, source: 'passive', reviewState: 'suggested', needsReview: b.needsReview,
    reviewFlagReason: b.flagReason, integrityFlags: b.flags, idleOverrideSeconds: session.idleOverrideSeconds,
    billingCodeId: session.billingCodeId, workTargetId: session.workTargetId, workLocation: session.workLocation,
    ...(b.subThreshold ? { billable: false } : {}),
    description: session.description, seatId: seatId ?? null,
  });
}

/** Data contract for InterruptWorkInput. */
export interface InterruptWorkInput {
  readonly staffId: string;
  readonly engagementId?: string | null;
  readonly billingCodeId?: string | null;
  readonly description: string;
  readonly billable?: boolean;
  readonly atIso?: string;
  readonly seatId?: string | null;
}

/** Result of a 1-click Interrupt / Switch action. */
export interface InterruptWorkResult {
  readonly closedSegment: TimeEntry;
  readonly interrupted: InterruptedSession;
  readonly activeTimer: ActiveTimer;
}

function snapshotActiveWork(ledger: TimeBillingLedger, staffId: string, atIso: string): InterruptedSession {
  const timer = ledger.activeTimers.find((t) => t.staffId === staffId);
  if (timer !== undefined) {
    return {
      staffId: timer.staffId, kind: 'timer', engagementId: timer.engagementId, billingCodeId: timer.billingCodeId,
      description: timer.description, billable: timer.billable, timeZone: timer.timeZone, interruptedAt: atIso,
      workTargetId: timer.workTargetId, workLocation: timer.workLocation, crewTag: timer.crewTag, equipmentTag: timer.equipmentTag,
    };
  }
  const passive = ledger.passiveSessions.find((p) => p.staffId === staffId);
  if (passive === undefined) fail('NOT_FOUND', `No active timer or passive session to interrupt for staff: ${staffId}`);
  return {
    staffId: passive.staffId, kind: 'passive', engagementId: passive.engagementId, billingCodeId: passive.billingCodeId,
    description: passive.description, billable: true, timeZone: passive.timeZone, interruptedAt: atIso,
    workTargetId: passive.workTargetId, workLocation: passive.workLocation, crewTag: null, equipmentTag: null,
  };
}

/** 1-click Interrupt / Switch: suspend active timer or passive session on A and start timer on B. */
export function interruptActiveWork(ledger: TimeBillingLedger, input: InterruptWorkInput): InterruptWorkResult {
  const atIso = input.atIso ?? new Date().toISOString();
  const saved = snapshotActiveWork(ledger, input.staffId, atIso);
  const closedSegment = saved.kind === 'timer'
    ? stopTimer(ledger, input.staffId, atIso, input.seatId)
    : stopPassiveSession(ledger, input.staffId, atIso, input.seatId);
  ledger.interruptedSessions.push(saved);
  const nextTimer = startTimer(ledger, {
    staffId: input.staffId,
    engagementId: input.engagementId ?? null,
    billingCodeId: input.billingCodeId ?? null,
    description: input.description,
    ...(input.billable !== undefined ? { billable: input.billable } : {}),
    startedAt: atIso,
    timeZone: saved.timeZone,
  });
  return { closedSegment, interrupted: saved, activeTimer: nextTimer };
}

/** Resume the most recently interrupted work session on A after finishing interruption B. */
export function resumeInterruptedWork(
  ledger: TimeBillingLedger,
  staffId: string,
  atIso?: string,
  seatId?: string | null,
): { readonly interruptionEntry: TimeEntry; readonly resumed: ActiveTimer | PassiveSession } {
  const revIdx = [...ledger.interruptedSessions].reverse().findIndex((s) => s.staffId === staffId);
  if (revIdx < 0) fail('NOT_FOUND', `No interrupted session to resume for staff: ${staffId}`);
  const actualIdx = ledger.interruptedSessions.length - 1 - revIdx;
  const saved = ledger.interruptedSessions[actualIdx];
  if (saved === undefined) fail('NOT_FOUND', `No interrupted session to resume for staff: ${staffId}`);
  const nowIso = atIso ?? new Date().toISOString();
  const interruptionEntry = stopTimer(ledger, staffId, nowIso, seatId);
  ledger.interruptedSessions.splice(actualIdx, 1);
  const resumed = saved.kind === 'timer'
    ? startTimer(ledger, {
      staffId: saved.staffId, engagementId: saved.engagementId, billingCodeId: saved.billingCodeId,
      description: saved.description, billable: saved.billable, startedAt: nowIso, timeZone: saved.timeZone,
      workTargetId: saved.workTargetId, workLocation: saved.workLocation,
      crewTag: saved.crewTag, equipmentTag: saved.equipmentTag,
    })
    : startPassiveSession(ledger, {
      staffId: saved.staffId, engagementId: saved.engagementId, billingCodeId: saved.billingCodeId,
      description: saved.description, startedAt: nowIso, timeZone: saved.timeZone,
      workTargetId: saved.workTargetId, workLocation: saved.workLocation,
    });
  return { interruptionEntry, resumed };
}
