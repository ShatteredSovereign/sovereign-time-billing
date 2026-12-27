/**
 * Masks client tax identifiers and bank routing/account numbers before archive export.
 */
import { maskAccountLast4, maskTaxId, scrubFreeTextIds } from './archive-ids.ts';

export {
  containsRawSensitiveValue,
  containsRawSsnOrEin,
  containsRawTaxId,
  maskTaxId,
  scrubFreeTextIds,
} from './archive-ids.ts';

const SENSITIVE_KEYS: ReadonlySet<string> = new Set([
  'taxid',
  'tin',
  'ein',
  'ssn',
  'taxpayerid',
  'taxidentificationnumber',
  'taxpayeridentificationnumber',
  'federaltaxid',
  'federalein',
  'socialsecuritynumber',
  'routing',
  'routingnumber',
  'routingno',
  'account',
  'accountnumber',
  'accountno',
  'accountnum',
  'acct',
  'acctno',
  'acctnum',
  'acctnumber',
  'bankrouting',
  'bankaccount',
  'bankroutingnumber',
  'bankaccountnumber',
  'aba',
  'abarouting',
  'abaroutingnumber',
  'abanumber',
  'iban',
  'ibannumber',
  'statetaxid',
  'stateregistrationid',
  'stateregno',
  'stateregistrationnumber',
  'stateregistration',
  'stateregistrationno',
  'salestaxid',
  'salestaxaccount',
  'salestaxnumber',
  'sutaaccountnumber',
  'sutaaccount',
  'sutaaccountno',
  'sutataxid',
]);
const BLOCKED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);
const STATE_ACCOUNT_KEYS: ReadonlySet<string> = new Set([
  'statetaxid', 'stateregistrationid', 'stateregno', 'stateregistrationnumber',
  'stateregistration', 'stateregistrationno', 'salestaxid', 'salestaxaccount',
  'salestaxnumber', 'sutaaccountnumber', 'sutaaccount', 'sutaaccountno', 'sutataxid',
  'accountnumber', 'registrationid',
]);

function normalizeSensitiveKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, '');
}

function pluralStem(normalized: string): string | null {
  if (normalized.endsWith('s') && normalized.length > 1) return normalized.slice(0, -1);
  return null;
}

function matchesSensitiveKey(normalized: string): boolean {
  if (SENSITIVE_KEYS.has(normalized)) return true;
  const stem = pluralStem(normalized);
  return stem !== null && SENSITIVE_KEYS.has(stem);
}

/** True when a field name is a tax identifier or bank routing/account number. */
export function isSensitiveArchiveKey(key: string): boolean {
  return matchesSensitiveKey(normalizeSensitiveKey(key));
}

function maskLeaf(key: string, value: string): string {
  const normalized = key.toLowerCase().replace(/[_-]/g, '');
  return STATE_ACCOUNT_KEYS.has(normalized) ? maskAccountLast4(value) : maskTaxId(value);
}

function maskSensitiveValue(value: unknown, key: string): unknown {
  if (typeof value === 'string') return maskLeaf(key, value);
  if (typeof value === 'number' && Number.isFinite(value)) return maskLeaf(key, String(value));
  if (Array.isArray(value)) return value.map((item) => maskSensitiveValue(item, key));
  if (typeof value !== 'object' || value === null) return value;
  return maskSensitiveObject(value as Record<string, unknown>);
}

function maskSensitiveObject(rec: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec)) {
    if (BLOCKED_KEYS.has(key)) continue;
    out[key] = maskSensitiveValue(rec[key], key);
  }
  return out;
}

function maskValue(key: string, value: unknown): unknown {
  if (isSensitiveArchiveKey(key)) return maskSensitiveValue(value, key);
  return maskArchiveRecord(value);
}

function maskObjectRecord(rec: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec)) {
    if (BLOCKED_KEYS.has(key)) continue;
    out[key] = maskValue(key, rec[key]);
  }
  return out;
}

/** Recursively masks tax and banking identifiers on a JSON-like archive payload. */
export function maskArchiveRecord(value: unknown): unknown {
  if (typeof value === 'string') return scrubFreeTextIds(value);
  if (Array.isArray(value)) return value.map((item) => maskArchiveRecord(item));
  if (typeof value !== 'object' || value === null) return value;
  return maskObjectRecord(value as Record<string, unknown>);
}
