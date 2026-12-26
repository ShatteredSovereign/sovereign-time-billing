/**
 * IANA timezone-aware date derivation, ISO timestamp parsing, and billing-increment rounding.
 * Prevents UTC date drift (e.g. 11:30 PM America/Chicago) and DST duration distortion.
 */
import { fail } from './errors.ts';

export const DEFAULT_TIME_ZONE = 'America/Chicago';
const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const ISO_TS_ZONE_RE = /(?:Z|[+-]\d{2}:\d{2})$/;

/** Validate an IANA timezone identifier (e.g. "America/Chicago"). */
export function assertIanaTimeZone(timeZone: string): string {
  const trimmed = timeZone.trim();
  if (trimmed.length === 0) {
    fail('INVALID_INPUT', 'timeZone must not be empty');
  }
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: trimmed });
  } catch {
    fail('INVALID_INPUT', `Invalid IANA timeZone: "${timeZone}"`);
  }
  return trimmed;
}

/** Parse and validate an ISO-8601 timestamp with an explicit UTC or offset suffix. */
export function assertIsoTimestamp(value: string, label = 'timestamp'): number {
  const trimmed = value.trim();
  if (!ISO_TS_ZONE_RE.test(trimmed)) {
    fail('INVALID_INPUT', `${label} must include an explicit timezone offset or Z`);
  }
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) {
    fail('INVALID_INPUT', `Invalid ${label}: "${value}"`);
  }
  return ms;
}

/** Derive YYYY-MM-DD local calendar date for an instant in the given IANA timezone. */
export function toLocalDateInZone(instant: string | number, timeZone: string): string {
  const tz = assertIanaTimeZone(timeZone);
  const ms = typeof instant === 'number' ? instant : assertIsoTimestamp(instant, 'instant');
  if (!Number.isFinite(ms)) {
    fail('INVALID_INPUT', 'instant must be a finite epoch millisecond value');
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(ms));
  const byType = new Map(parts.map((p) => [p.type, p.value]));
  return `${byType.get('year') ?? ''}-${byType.get('month') ?? ''}-${byType.get('day') ?? ''}`;
}

/** Compute exact non-negative elapsed seconds between two ISO-8601 UTC/offset timestamps. */
export function computeElapsedRawSeconds(startedAt: string, endedAt: string): number {
  const startMs = assertIsoTimestamp(startedAt, 'startedAt');
  const endMs = assertIsoTimestamp(endedAt, 'endedAt');
  if (endMs < startMs) {
    fail('INVALID_INPUT', 'endedAt must be >= startedAt');
  }
  return Math.floor((endMs - startMs) / MS_PER_SECOND);
}

/** Round raw seconds up to the nearest billing increment in minutes (0s -> 0m). */
export function roundSecondsToIncrementMinutes(rawSeconds: number, incrementMinutes: number): number {
  if (!Number.isSafeInteger(rawSeconds) || rawSeconds < 0) {
    fail('INVALID_INPUT', 'rawSeconds must be a non-negative safe integer');
  }
  if (!Number.isSafeInteger(incrementMinutes) || incrementMinutes <= 0) {
    fail('INVALID_INPUT', 'incrementMinutes must be a positive safe integer');
  }
  if (rawSeconds === 0) return 0;
  const incrementSeconds = incrementMinutes * SECONDS_PER_MINUTE;
  const blocks = Math.ceil(rawSeconds / incrementSeconds);
  return blocks * incrementMinutes;
}
