/**
 * Target engagement resolution (with internal overhead fallback) and active billing code validation.
 */
import { assertIanaTimeZone, assertIsoDate, assertPositiveInt, computeElapsedRawSeconds, fail, toLocalDateInZone } from '../core/index.ts';
import { OVERHEAD_ENGAGEMENT_ID, ensureInternalOverhead } from './codes.ts';
import type { TimeBillingLedger } from './types.ts';

const MIN_MEMO_LEN = 3;

/** Resolved engagement & billing code target (routes uncoded work to internal overhead). */
export interface ResolvedWorkTarget {
  readonly engagementId: string;
  readonly billingCodeId: string | null;
  readonly isOverhead: boolean;
}

/** Resolve target engagement or automatically route uncoded time to internal overhead. */
export function resolveTargetEngagement(
  ledger: TimeBillingLedger,
  engagementId: string | null | undefined,
  billingCodeId: string | null | undefined,
): ResolvedWorkTarget {
  if (engagementId === undefined || engagementId === null || engagementId === '') {
    const ov = ensureInternalOverhead(ledger);
    return { engagementId: ov.engagementId, billingCodeId: billingCodeId ?? ov.billingCodeId, isOverhead: true };
  }
  const eng = ledger.engagements.find((e) => e.id === engagementId);
  if (eng === undefined) fail('NOT_FOUND', `Engagement not found: ${engagementId}`);
  if (eng.status !== 'active') {
    fail('STATE_CONFLICT', `Cannot track time on ${eng.status} engagement: ${engagementId}`);
  }
  return { engagementId: eng.id, billingCodeId: billingCodeId ?? null, isOverhead: eng.id === OVERHEAD_ENGAGEMENT_ID };
}

/** Validate that a billing code exists, is active (not archived), and satisfies requireMemo. */
export function validateActiveCode(ledger: TimeBillingLedger, codeId: string | null, description: string): boolean | null {
  if (codeId === null) return null;
  const code = ledger.billingCodes.find((c) => c.id === codeId);
  if (code === undefined) fail('NOT_FOUND', `Billing code not found: ${codeId}`);
  if (!code.active) fail('STATE_CONFLICT', `Billing code is archived: ${codeId}`);
  if (code.requireMemo && description.trim().length < MIN_MEMO_LEN) {
    fail('INVALID_INPUT', `Billing code ${code.code} requires a descriptive memo`);
  }
  return code.billable;
}

/** Return true if the referenced work target is an unapproved pending-authorization change order. */
export function isPendingChangeOrder(ledger: TimeBillingLedger, workTargetId: string | null | undefined): boolean {
  if (workTargetId === undefined || workTargetId === null) return false;
  const wt = ledger.workTargets.find((w) => w.id === workTargetId);
  return wt !== undefined && wt.status === 'pending_authorization';
}

const SECONDS_PER_MINUTE = 60;
const MAX_MINUTES_PER_DAY = 1440;

/** Resolved timing fields for a TimeEntry. */
export interface EntryTiming {
  readonly localDate: string;
  readonly timeZone: string;
  readonly rawSeconds: number;
  readonly minutes: number;
}

/** Input slice needed to resolve timing. */
export interface EntryTimingInput {
  readonly date?: string;
  readonly timeZone?: string;
  readonly startedAt?: string | null;
  readonly endedAt?: string | null;
  readonly rawSeconds?: number;
  readonly minutes?: number;
}

function computeRawSecondsForInput(input: EntryTimingInput): number {
  if (input.rawSeconds !== undefined) return input.rawSeconds;
  if (input.startedAt !== undefined && input.startedAt !== null && input.endedAt !== undefined && input.endedAt !== null) {
    return computeElapsedRawSeconds(input.startedAt, input.endedAt);
  }
  return assertPositiveInt(input.minutes ?? 0, 'minutes', MAX_MINUTES_PER_DAY) * SECONDS_PER_MINUTE;
}

function computeMinutesForInput(input: EntryTimingInput, rawSeconds: number): number {
  if (input.minutes !== undefined) {
    return input.minutes === 0 ? 0 : assertPositiveInt(input.minutes, 'minutes', MAX_MINUTES_PER_DAY);
  }
  return rawSeconds === 0 ? 0 : Math.max(1, Math.round(rawSeconds / SECONDS_PER_MINUTE));
}

/** Resolve localDate (in IANA timezone), rawSeconds, and whole minutes for a time entry. */
export function resolveEntryTiming(ledger: TimeBillingLedger, input: EntryTimingInput): EntryTiming {
  const timeZone = assertIanaTimeZone(input.timeZone ?? ledger.settings.timeZone);
  const rawSeconds = computeRawSecondsForInput(input);
  const minutes = computeMinutesForInput(input, rawSeconds);
  const anchor = input.endedAt ?? input.startedAt ?? new Date().toISOString();
  const localDate = input.date !== undefined ? assertIsoDate(input.date, 'time entry date') : toLocalDateInZone(anchor, timeZone);
  return { localDate, timeZone, rawSeconds, minutes };
}
