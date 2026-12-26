/**
 * Deterministic input validators using ReadonlySet and finite numeric guards (FM-026, FM-029).
 */
import { fail } from './errors.ts';

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const DEFAULT_MAX_TEXT_LEN = 500;
const MS_PER_DAY = 86_400_000;

/** Validate a non-empty trimmed string within a maximum length. */
export function assertNonEmptyText(value: string, label: string, maxLen = DEFAULT_MAX_TEXT_LEN): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    fail('INVALID_INPUT', `${label} must not be empty`);
  }
  if (trimmed.length > maxLen) {
    fail('INVALID_INPUT', `${label} exceeds maximum length of ${maxLen}`);
  }
  return trimmed;
}

/** Validate a safe identifier (alphanumeric, dots, underscores, hyphens). */
export function assertSafeId(value: string, label: string): string {
  const trimmed = value.trim();
  if (!SAFE_ID_RE.test(trimmed)) {
    fail('INVALID_INPUT', `${label} must match [a-zA-Z0-9][a-zA-Z0-9._-]{0,63}`);
  }
  return trimmed;
}

/** Validate a real calendar date in YYYY-MM-DD format. */
export function assertIsoDate(value: string, label = 'date'): string {
  const match = ISO_DATE_RE.exec(value);
  if (match === null) {
    fail('INVALID_INPUT', `${label} must be YYYY-MM-DD`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  const valid =
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day;
  if (!valid) {
    fail('INVALID_INPUT', `${label} is not a valid calendar date: ${value}`);
  }
  return value;
}

/** Compute whole calendar days between two YYYY-MM-DD dates (later - earlier). */
export function daysBetweenIsoDates(earlier: string, later: string): number {
  assertIsoDate(earlier, 'earlier date');
  assertIsoDate(later, 'later date');
  const msA = Date.parse(`${earlier}T00:00:00Z`);
  const msB = Date.parse(`${later}T00:00:00Z`);
  return Math.floor((msB - msA) / MS_PER_DAY);
}

/** Validate a positive finite integer within an optional maximum bound. */
export function assertPositiveInt(value: number, label: string, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isFinite(value) || !Number.isSafeInteger(value) || value <= 0 || value > max) {
    fail('INVALID_INPUT', `${label} must be a positive integer <= ${max}`);
  }
  return value;
}

/** Validate that a string belongs to an allowed ReadonlySet of values. */
export function assertInSet<T extends string>(value: string, allowed: ReadonlySet<T>, label: string): T {
  if (!allowed.has(value as T)) {
    fail('INVALID_INPUT', `Invalid ${label}: "${value}"`);
  }
  return value as T;
}
