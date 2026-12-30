/**
 * Dollar, hour, and identifier parsing for the local practice UI.
 * Money stays integer cents; hours convert to whole minutes without floating-point math.
 */
import { fail, parseMoneyToCents } from '../core/index.ts';

const HOURS_PATTERN = /^(\d+)(?:\.(\d{1,2}))?$/;
const BIDI_AND_DELETE = /[\u007F\u202A-\u202E\u2066-\u2069]/;
const MIN_PRINTABLE_CODE = 32;
const TAB_CODE = 9;
const LF_CODE = 10;
const CR_CODE = 13;

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code < MIN_PRINTABLE_CODE && code !== TAB_CODE && code !== LF_CODE && code !== CR_CODE) return true;
  }
  return false;
}

const MAX_HOUR_HUNDREDTHS = 2_400;
const MAX_ID_ATTEMPTS = 999;
const SLUG_MAX = 48;

/** Reject control characters and bidirectional overrides in UI text. */
export function requireSafeText(value: string, label: string): string {
  if (hasControlChar(value) || BIDI_AND_DELETE.test(value)) fail('INVALID_INPUT', `${label} contains characters that cannot be saved`);
  return value;
}

/** Parse a dollar string such as 250.00 into integer cents. */
export function parseDollarCents(raw: string, label: string): number {
  requireSafeText(raw, label);
  try {
    return parseMoneyToCents(raw);
  } catch {
    fail('INVALID_INPUT', `${label} must be a dollar amount such as 250.00`);
  }
}

/** Parse optional dollar text; blank means zero cents. */
export function parseOptionalDollarCents(raw: string, label: string): number {
  return raw.trim() === '' ? 0 : parseDollarCents(raw, label);
}

function hourHundredths(raw: string): number {
  const match = HOURS_PATTERN.exec(raw.trim());
  if (match === null) fail('INVALID_INPUT', 'Hours must look like 1 or 1.50');
  const whole = Number(match[1]);
  const frac = Number((match[2] ?? '').padEnd(2, '0'));
  const hundredths = whole * 100 + frac;
  if (!Number.isSafeInteger(hundredths) || hundredths <= 0 || hundredths > MAX_HOUR_HUNDREDTHS) {
    fail('INVALID_INPUT', 'Hours must be greater than zero and no more than 24');
  }
  return hundredths;
}

/** Convert hours such as 1.50 into whole minutes (90). */
export function parseHoursToMinutes(raw: string): number {
  const hundredths = hourHundredths(requireSafeText(raw, 'Hours'));
  const minuteHundredths = hundredths * 60;
  if (minuteHundredths % 100 !== 0) fail('INVALID_INPUT', 'Hours must convert to whole minutes');
  return minuteHundredths / 100;
}

/** Build a filesystem-safe id slug from a display name. */
export function slugId(name: string, fallback: string): string {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX);
  if (slug.length === 0 || !/^[a-z0-9]/.test(slug)) return fallback;
  return slug;
}

/** Return base when unused, otherwise base-2, base-3, and so on. */
export function uniqueId(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; n <= MAX_ID_ATTEMPTS; n += 1) {
    const candidate = `${base.slice(0, 60)}-${String(n)}`;
    if (!taken.has(candidate)) return candidate;
  }
  fail('STATE_CONFLICT', 'Could not assign a unique id');
}
