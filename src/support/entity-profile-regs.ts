/**
 * State registration parsers for sovereign.entity-profile.v1 documents.
 */
import { fail } from '../core/index.ts';
import { maskAccountLast4, redactEinTinText } from './ein-mask.ts';

/** Canonical state registration row. */
export interface EntityProfileRegistration {
  readonly state: string;
  readonly accountType: string;
  readonly accountNumber: string;
  readonly effectiveDate?: string;
}

const MAX_TEXT = 80;
const MAX_ACCOUNT = 64;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function failProfile(message: string): never {
  fail('INVALID_INPUT', redactEinTinText(message));
}

function requiredText(obj: Record<string, unknown>, key: string, maxLen: number): string {
  const value = obj[key];
  if (typeof value !== 'string' || value.trim() === '') {
    failProfile(`entity-profile.json stateRegistrations ${key} is required`);
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLen) failProfile(`entity-profile.json field "${key}" exceeds ${maxLen} characters`);
  return trimmed;
}

function optionalDate(obj: Record<string, unknown>): string | undefined {
  const value = obj['effectiveDate'];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    failProfile('entity-profile.json stateRegistrations effectiveDate must be YYYY-MM-DD');
  }
  return value;
}

function parseRegistrationRow(raw: unknown): EntityProfileRegistration {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    failProfile('entity-profile.json stateRegistrations entries must be objects');
  }
  const obj = raw as Record<string, unknown>;
  const accountRaw = typeof obj['accountNumber'] === 'string' && obj['accountNumber'].trim() !== ''
    ? obj['accountNumber']
    : obj['registrationId'];
  const row: EntityProfileRegistration = {
    state: requiredText(obj, 'state', 2).toUpperCase(),
    accountType: requiredText(obj, 'accountType', MAX_TEXT),
    accountNumber: requiredText({ accountNumber: accountRaw }, 'accountNumber', MAX_ACCOUNT),
  };
  const effectiveDate = optionalDate(obj);
  return effectiveDate === undefined ? row : { ...row, effectiveDate };
}

function mapStateKey(key: string, fallbackState: string): string {
  return key.trim().length === 2 ? key.trim().toUpperCase() : fallbackState;
}

function mapAccountValue(value: unknown): string {
  if (typeof value !== 'string' || value.trim() === '') {
    const shown = typeof value === 'string' ? maskAccountLast4(value) : '****';
    failProfile(`entity-profile.json registration map value is invalid (${shown})`);
  }
  return value.trim();
}

function mapRows(
  raw: unknown,
  accountType: string,
  fallbackState: string,
): EntityProfileRegistration[] {
  if (raw === undefined || raw === null) return [];
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    failProfile('entity-profile.json registration maps must be objects');
  }
  return Object.entries(raw as Record<string, unknown>).map(([key, value]) => ({
    state: mapStateKey(key, fallbackState),
    accountType,
    accountNumber: mapAccountValue(value),
  }));
}

function parseRegistrationArray(raw: unknown): EntityProfileRegistration[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) failProfile('entity-profile.json stateRegistrations must be an array');
  return raw.map((item) => parseRegistrationRow(item));
}

/** Parse stateRegistrations plus stateTaxIds / payrollAccountIds aliases. */
export function parseProfileRegistrations(
  obj: unknown,
  fallbackState: string,
): EntityProfileRegistration[] {
  const rec = obj !== null && typeof obj === 'object' && !Array.isArray(obj) ? obj as Record<string, unknown> : {};
  return [
    ...parseRegistrationArray(rec['stateRegistrations']),
    ...mapRows(rec['stateTaxIds'], 'sales_tax', fallbackState),
    ...mapRows(rec['payrollAccountIds'], 'payroll', fallbackState),
  ];
}

/** Mask registration account numbers for display surfaces. */
export function maskProfileRegistrations(
  rows: readonly EntityProfileRegistration[],
): EntityProfileRegistration[] {
  return rows.map((row) => ({ ...row, accountNumber: maskAccountLast4(row.accountNumber) }));
}
