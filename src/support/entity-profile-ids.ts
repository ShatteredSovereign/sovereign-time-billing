/**
 * EIN, state, fiscal-year, accounting-method, and tax-year parsers for entity profiles.
 */
import { fail } from '../core/index.ts';
import { isCanonicalEin, maskEinTin, normalizeEin, redactEinTinText } from './ein-mask.ts';
import { aliasedProfileText, optionalRootText } from './entity-profile-compat.ts';

const MAX_EIN = 32;
const MAX_FY = 16;
const MAX_METHOD = 16;
const MAX_STATE = 2;
const MIN_TAX_YEAR = 1900;
const MAX_TAX_YEAR = 2100;
const MAX_DAY = 31;
const FY_END_RE = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/;
const FY_START_RE = /^(\d{2})-(\d{2})$/;
const ACCOUNTING_METHODS: ReadonlySet<string> = new Set(['cash', 'accrual', 'hybrid']);
const US_STATES: ReadonlySet<string> = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA',
  'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM',
  'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA',
  'WV', 'WI', 'WY',
]);

function failProfile(message: string): never {
  fail('INVALID_INPUT', redactEinTinText(message));
}

function readEinAlias(obj: unknown): string {
  const ein = optionalRootText(obj, 'ein', MAX_EIN);
  const tin = optionalRootText(obj, 'tin', MAX_EIN);
  if (ein !== '' && tin !== '' && normalizeMaybe(ein) !== normalizeMaybe(tin)) {
    failProfile('entity-profile.json ein and tin disagree');
  }
  return ein !== '' ? ein : tin;
}

function normalizeMaybe(raw: string): string {
  return isCanonicalEin(raw) ? normalizeEin(raw) : raw;
}

/** Parse optional ein/tin; empty means not provided. */
export function parseProfileEin(obj: unknown): string {
  const raw = readEinAlias(obj);
  if (raw === '') return '';
  if (!isCanonicalEin(raw)) failProfile(`entity-profile.json ein is invalid (${maskEinTin(raw)})`);
  return normalizeEin(raw);
}

function parseMmDd(raw: string, label: string): { month: number; day: number; mmdd: string } {
  const match = FY_END_RE.exec(raw);
  if (match === null) failProfile(`entity-profile.json ${label} must be MM-DD or YYYY-MM-DD`);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > MAX_DAY) {
    failProfile(`entity-profile.json ${label} is not a valid month/day`);
  }
  return { month, day, mmdd: `${match[2]}-${match[3]}` };
}

function dayBeforeMmDd(mmdd: string): string {
  const match = FY_START_RE.exec(mmdd);
  if (match === null) failProfile('entity-profile.json fiscalYearStart must be MM-DD');
  const date = new Date(Date.UTC(2025, Number(match[1]) - 1, Number(match[2])));
  date.setUTCDate(date.getUTCDate() - 1);
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${month}-${day}`;
}

/** Parse fiscalYearEnd, reducing YYYY-MM-DD and deriving from fiscalYearStart. */
export function parseProfileFiscalYearEnd(obj: unknown): string {
  const end = optionalRootText(obj, 'fiscalYearEnd', MAX_FY);
  if (end !== '') return parseMmDd(end, 'fiscalYearEnd').mmdd;
  const start = optionalRootText(obj, 'fiscalYearStart', MAX_FY);
  if (start === '') return '12-31';
  return dayBeforeMmDd(parseMmDd(start, 'fiscalYearStart').mmdd);
}

/** Parse accountingMethod / accountingBasis; default accrual. */
export function parseProfileAccountingMethod(obj: unknown): string {
  const method = aliasedProfileText(obj, 'accountingMethod', 'accountingBasis', MAX_METHOD).toLowerCase();
  if (method === '') return 'accrual';
  if (!ACCOUNTING_METHODS.has(method)) {
    failProfile('entity-profile.json accountingMethod must be cash, accrual, or hybrid');
  }
  return method;
}

function canonicalState(raw: string): string {
  const state = raw.trim().toUpperCase();
  if (state === '') return '';
  if (state.length !== MAX_STATE || !US_STATES.has(state)) {
    failProfile('entity-profile.json state must be a 2-letter US state or DC');
  }
  return state;
}

/** Parse optional 2-letter state, defaulting from address.state when valid. */
export function parseProfileState(obj: unknown, addressState: string): string {
  const explicit = aliasedProfileText(obj, 'state', 'filingState', 32);
  if (explicit !== '') return canonicalState(explicit);
  const fromAddress = addressState.trim().toUpperCase();
  if (fromAddress.length === MAX_STATE && US_STATES.has(fromAddress)) return fromAddress;
  return '';
}

function taxYearValue(obj: unknown): unknown {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  return (obj as Record<string, unknown>)['taxYear'];
}

/** Parse optional taxYear integer in 1900-2100. */
export function parseProfileTaxYear(obj: unknown): number | undefined {
  const value = taxYearValue(obj);
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    failProfile('entity-profile.json taxYear must be an integer');
  }
  if (value < MIN_TAX_YEAR || value > MAX_TAX_YEAR) {
    failProfile('entity-profile.json taxYear must be between 1900 and 2100');
  }
  return value;
}
