/**
 * Calendar helpers for recurring monthly/quarterly billing dates.
 */
import { assertIsoDate, fail } from '../core/index.ts';

const MONTHS_IN_YEAR = 12;
const MONTHLY_STEP = 1;
const QUARTERLY_STEP = 3;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Add whole calendar months to a YYYY-MM-DD date, clamping the day to month end. */
export function addCalendarMonths(isoDate: string, months: number): string {
  assertIsoDate(isoDate, 'date');
  if (!Number.isSafeInteger(months) || months <= 0) {
    fail('INVALID_INPUT', 'months must be a positive safe integer');
  }
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  const day = Number(isoDate.slice(8, 10));
  const total = month - 1 + months;
  const nextYear = year + Math.floor(total / MONTHS_IN_YEAR);
  const nextMonth = (total % MONTHS_IN_YEAR) + 1;
  const clampedDay = Math.min(day, daysInMonth(nextYear, nextMonth));
  return `${String(nextYear)}-${pad2(nextMonth)}-${pad2(clampedDay)}`;
}

/** Advance a billing date by one monthly or quarterly cadence step. */
export function advanceCadenceDate(isoDate: string, cadence: 'monthly' | 'quarterly'): string {
  return addCalendarMonths(isoDate, cadence === 'quarterly' ? QUARTERLY_STEP : MONTHLY_STEP);
}
