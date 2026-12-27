/**
 * Field parsers for sovereign.entity-profile.v1 documents.
 */
import { fail } from '../core/index.ts';
import { maskEinTin, redactEinTinText, taxIdDigits } from './ein-mask.ts';

/** Postal address carried on the shared entity profile. */
export interface EntityProfileAddress {
  readonly line1: string;
  readonly line2: string;
  readonly city: string;
  readonly state: string;
  readonly postalCode: string;
}

/** Canonical schema tag for the shared entity profile. */
export const ENTITY_PROFILE_SCHEMA = 'sovereign.entity-profile.v1';

/** Parsed `sovereign.entity-profile.v1` document. */
export interface EntityProfile {
  readonly schema: typeof ENTITY_PROFILE_SCHEMA;
  readonly legalName: string;
  readonly dbaName: string;
  readonly ein: string;
  readonly entityType: string;
  readonly fiscalYearEnd: string;
  readonly accountingMethod: string;
  readonly address: EntityProfileAddress;
  readonly phone: string;
  readonly email: string;
}

const MAX_TEXT = 200;
const MAX_SHORT = 80;
const MAX_STATE = 32;
const MAX_POSTAL = 16;
const MAX_FY_END = 16;
const MAX_METHOD = 16;
const MAX_EIN = 32;
const MAX_PHONE = 40;
const MAX_MONTH = 12;
const MAX_DAY = 31;
const EIN_DIGITS = 9;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const FY_END_RE = /^(?:(\d{4})-)?(\d{2})-(\d{2})$/;
const ACCOUNTING_METHODS: ReadonlySet<string> = new Set(['', 'cash', 'accrual']);

function failProfile(message: string): never {
  fail('INVALID_INPUT', redactEinTinText(message));
}

function asProfileObject(raw: unknown, label: string): Record<string, unknown> {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    failProfile(`${label} must be a JSON object`);
  }
  return raw as Record<string, unknown>;
}

function optionalProfileText(obj: Record<string, unknown>, key: string, maxLen: number): string {
  const value = obj[key];
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') failProfile(`entity-profile.json field "${key}" must be a string`);
  const trimmed = value.trim();
  if (trimmed.length > maxLen) failProfile(`entity-profile.json field "${key}" exceeds ${maxLen} characters`);
  return trimmed;
}

function readProfileSchema(obj: Record<string, unknown>): typeof ENTITY_PROFILE_SCHEMA {
  const schema = obj['schema'];
  const version = obj['schemaVersion'];
  const tag = typeof schema === 'string' ? schema : typeof version === 'string' ? version : '';
  if (typeof schema === 'string' && typeof version === 'string' && schema !== version) {
    fail('STORAGE_CORRUPT', 'entity-profile.json schema and schemaVersion disagree');
  }
  if (tag !== ENTITY_PROFILE_SCHEMA) {
    fail('STORAGE_CORRUPT', `entity-profile.json schema must be "${ENTITY_PROFILE_SCHEMA}"`);
  }
  return ENTITY_PROFILE_SCHEMA;
}

function parseProfileEin(obj: Record<string, unknown>): string {
  const raw = optionalProfileText(obj, 'ein', MAX_EIN);
  if (raw === '') return '';
  if (taxIdDigits(raw).length !== EIN_DIGITS) {
    failProfile(`entity-profile.json ein is invalid (${maskEinTin(raw)})`);
  }
  return raw;
}

function parseProfileFiscalYearEnd(obj: Record<string, unknown>): string {
  const raw = optionalProfileText(obj, 'fiscalYearEnd', MAX_FY_END);
  if (raw === '') return '';
  const match = FY_END_RE.exec(raw);
  if (match === null) failProfile('entity-profile.json fiscalYearEnd must be MM-DD or YYYY-MM-DD');
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > MAX_MONTH || day < 1 || day > MAX_DAY) {
    failProfile('entity-profile.json fiscalYearEnd is not a valid month/day');
  }
  return raw;
}

function parseProfileAccountingMethod(obj: Record<string, unknown>): string {
  const method = optionalProfileText(obj, 'accountingMethod', MAX_METHOD).toLowerCase();
  if (!ACCOUNTING_METHODS.has(method)) {
    failProfile('entity-profile.json accountingMethod must be cash or accrual');
  }
  return method;
}

function parseProfileEmail(obj: Record<string, unknown>): string {
  const raw = optionalProfileText(obj, 'email', MAX_TEXT);
  if (raw === '') return '';
  if (!EMAIL_RE.test(raw)) failProfile('entity-profile.json email is invalid');
  return raw;
}

function parseProfileAddress(raw: unknown): EntityProfileAddress {
  if (raw === undefined || raw === null) {
    return { line1: '', line2: '', city: '', state: '', postalCode: '' };
  }
  const obj = asProfileObject(raw, 'entity-profile.json address');
  return {
    line1: optionalProfileText(obj, 'line1', MAX_TEXT),
    line2: optionalProfileText(obj, 'line2', MAX_TEXT),
    city: optionalProfileText(obj, 'city', MAX_SHORT),
    state: optionalProfileText(obj, 'state', MAX_STATE),
    postalCode: optionalProfileText(obj, 'postalCode', MAX_POSTAL),
  };
}

function parseProfileIdentity(obj: Record<string, unknown>): {
  readonly legalName: string;
  readonly dbaName: string;
  readonly entityType: string;
  readonly phone: string;
} {
  const legalName = optionalProfileText(obj, 'legalName', MAX_TEXT);
  if (legalName === '') failProfile('entity-profile.json legalName is required');
  return {
    legalName,
    dbaName: optionalProfileText(obj, 'dbaName', MAX_TEXT),
    entityType: optionalProfileText(obj, 'entityType', MAX_SHORT),
    phone: optionalProfileText(obj, 'phone', MAX_PHONE),
  };
}

/** Parse a profile object; unknown schema versions fail closed. */
export function parseEntityProfile(raw: unknown): EntityProfile {
  const obj = asProfileObject(raw, 'entity-profile.json');
  const identity = parseProfileIdentity(obj);
  return {
    schema: readProfileSchema(obj),
    legalName: identity.legalName,
    dbaName: identity.dbaName,
    ein: parseProfileEin(obj),
    entityType: identity.entityType,
    fiscalYearEnd: parseProfileFiscalYearEnd(obj),
    accountingMethod: parseProfileAccountingMethod(obj),
    address: parseProfileAddress(obj['address']),
    phone: identity.phone,
    email: parseProfileEmail(obj),
  };
}
