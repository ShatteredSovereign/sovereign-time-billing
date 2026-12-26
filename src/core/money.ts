/**
 * Exact integer-cent money arithmetic (FM-023 & FM-029).
 * All monetary amounts are represented as safe integer cents (minor units).
 */
import { fail } from './errors.ts';

const MONEY_PATTERN = /^(-)?\$?(\d+)(?:\.(\d{1,2}))?$/;
const MINUTES_PER_HOUR = 60;
const HALF_HOUR_MINUTES = 30;
const SECONDS_PER_HOUR = 3600;
const HALF_HOUR_SECONDS = 1800;
const CENTS_PER_DOLLAR = 100;
const BPS_SCALE = 10_000;

/** Assert that a value is a safe integer cent amount. */
export function assertCents(value: number, label = 'amount'): number {
  if (!Number.isFinite(value) || !Number.isSafeInteger(value)) {
    fail('INVALID_INPUT', `${label} must be a safe integer in cents`);
  }
  return value;
}

/** Assert that a cent amount is strictly positive (> 0). */
export function assertPositiveCents(value: number, label = 'amount'): number {
  assertCents(value, label);
  if (value <= 0) {
    fail('INVALID_INPUT', `${label} must be greater than zero`);
  }
  return value;
}

/** Assert that a cent amount is non-negative (>= 0). */
export function assertNonNegativeCents(value: number, label = 'amount'): number {
  assertCents(value, label);
  if (value < 0) {
    fail('INVALID_INPUT', `${label} cannot be negative`);
  }
  return value;
}

/** Parse a decimal currency string (e.g. "125.50", "-10", "$42.5") into exact integer cents. */
export function parseMoneyToCents(raw: string): number {
  const trimmed = raw.trim().replaceAll(',', '');
  const match = MONEY_PATTERN.exec(trimmed);
  if (match === null) {
    fail('INVALID_INPUT', `Invalid currency string: "${raw}"`);
  }
  const negative = match[1] === '-';
  const dollars = Number(match[2]);
  const fracPart = (match[3] ?? '').padEnd(2, '0');
  const cents = dollars * CENTS_PER_DOLLAR + Number(fracPart);
  const signed = negative ? -cents : cents;
  return assertCents(signed, 'parsed money');
}

/** Format integer cents as a fixed 2-decimal currency string (e.g. "$1,234.50" or "-$12.05"). */
export function formatCents(cents: number): string {
  assertCents(cents, 'cents');
  const negative = cents < 0;
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / CENTS_PER_DOLLAR);
  const rem = String(abs % CENTS_PER_DOLLAR).padStart(2, '0');
  const grouped = formatThousands(String(dollars));
  return `${negative ? '-' : ''}$${grouped}.${rem}`;
}

function formatThousands(digits: string): string {
  const out: string[] = [];
  for (let i = digits.length; i > 0; i -= 3) {
    const start = Math.max(0, i - 3);
    out.push(digits.slice(start, i));
  }
  return out.reverse().join(',');
}

/**
 * Compute billable amount in integer cents from duration in whole minutes and hourly rate in cents.
 * Uses exact half-up integer rounding: floor((minutes * rateCents + 30) / 60).
 */
export function computeTimeAmountCents(minutes: number, rateCentsPerHour: number): number {
  if (!Number.isSafeInteger(minutes) || minutes < 0) {
    fail('INVALID_INPUT', 'minutes must be a non-negative safe integer');
  }
  assertNonNegativeCents(rateCentsPerHour, 'rateCentsPerHour');
  const numerator = minutes * rateCentsPerHour + HALF_HOUR_MINUTES;
  const result = Math.floor(numerator / MINUTES_PER_HOUR);
  return assertCents(result, 'computed time amount');
}

/**
 * Compute exact integer-cent amount from raw seconds and hourly rate in cents.
 * Uses exact half-up integer rounding: floor((rawSeconds * rateCents + 1800) / 3600).
 */
export function computeSecondsAmountCents(rawSeconds: number, rateCentsPerHour: number): number {
  if (!Number.isSafeInteger(rawSeconds) || rawSeconds < 0) {
    fail('INVALID_INPUT', 'rawSeconds must be a non-negative safe integer');
  }
  assertNonNegativeCents(rateCentsPerHour, 'rateCentsPerHour');
  const numerator = rawSeconds * rateCentsPerHour + HALF_HOUR_SECONDS;
  const result = Math.floor(numerator / SECONDS_PER_HOUR);
  return assertCents(result, 'computed seconds amount');
}

/** Sum an array of integer cent values with safe-integer overflow protection. */
export function sumCents(values: readonly number[]): number {
  let total = 0;
  for (const v of values) {
    total = assertCents(total + assertCents(v, 'sum element'), 'sum total');
  }
  return total;
}

/** Compute percentage in basis points (e.g. 9250 = 92.50%) using exact integer math. */
export function computePercentBps(numerator: number, denominator: number): number {
  assertCents(numerator, 'numerator');
  assertCents(denominator, 'denominator');
  if (denominator <= 0) return 0;
  const scaled = numerator * BPS_SCALE;
  const half = Math.floor(denominator / 2);
  const rounded = scaled >= 0 ? Math.floor((scaled + half) / denominator) : -Math.floor((-scaled + half) / denominator);
  return assertCents(rounded, 'percentBps');
}

/** Format basis points (e.g. 9250) as a percentage string ("92.50%"). */
export function formatPercentBps(bps: number): string {
  assertCents(bps, 'bps');
  const neg = bps < 0;
  const abs = Math.abs(bps);
  const whole = Math.floor(abs / CENTS_PER_DOLLAR);
  const frac = String(abs % CENTS_PER_DOLLAR).padStart(2, '0');
  return `${neg ? '-' : ''}${whole}.${frac}%`;
}
