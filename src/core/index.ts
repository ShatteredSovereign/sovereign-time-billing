/**
 * Core primitives barrel export.
 */
export { TimeBillingError, fail, type TimeBillingErrorCode } from './errors.ts';
export {
  assertCents,
  assertNonNegativeCents,
  assertPositiveCents,
  computePercentBps,
  computeSecondsAmountCents,
  computeTimeAmountCents,
  formatCents,
  formatPercentBps,
  parseMoneyToCents,
  sumCents,
} from './money.ts';
export {
  assertInSet,
  assertIsoDate,
  assertNonEmptyText,
  assertPositiveInt,
  assertSafeId,
  daysBetweenIsoDates,
} from './validate.ts';
export {
  DEFAULT_TIME_ZONE,
  assertIanaTimeZone,
  assertIsoTimestamp,
  computeElapsedRawSeconds,
  roundSecondsToIncrementMinutes,
  toLocalDateInZone,
} from './time.ts';
export { encodeCsv, formatCsvCell, neutralizeCsvCell } from './csv.ts';
export {
  assertInsideRoot,
  ensureSafeDir,
  parseJsonSafe,
  readBoundedUtf8,
  writeJsonAtomic,
  writeTextAtomic,
} from './fs-atomic.ts';
