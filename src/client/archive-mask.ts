/**
 * Masks client tax identifiers and bank routing/account numbers before archive export.
 */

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
]);
const MASK_KEEP = 4;
const SSN_TEXT_RE = /\b\d{3}-\d{2}-\d{4}\b/g;
const EIN_TEXT_RE = /\b\d{2}-\d{7}\b/g;
const NINE_DIGIT_RE = /\b\d{9}\b/g;

function normalizeSensitiveKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, '');
}

function pluralStem(normalized: string): string | null {
  if (normalized.endsWith('s') && normalized.length > 1) return normalized.slice(0, -1);
  return null;
}

/** True when a field name is a tax identifier or bank routing/account number. */
export function isSensitiveArchiveKey(key: string): boolean {
  const normalized = normalizeSensitiveKey(key);
  if (SENSITIVE_KEYS.has(normalized)) return true;
  const stem = pluralStem(normalized);
  return stem !== null && SENSITIVE_KEYS.has(stem);
}

/** Masks a tax or banking identifier, keeping only the last four visible characters. */
export function maskTaxId(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.length <= MASK_KEEP) return '*'.repeat(trimmed.length);
  return `${'*'.repeat(trimmed.length - MASK_KEEP)}${trimmed.slice(-MASK_KEEP)}`;
}

/** True when an identifier still contains an unmasked digit run longer than four. */
export function containsRawTaxId(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  return digits.length > MASK_KEEP && !value.includes('*');
}

/** True when free text still embeds a raw SSN or EIN pattern. */
export function containsRawSsnOrEin(value: string): boolean {
  return new RegExp(SSN_TEXT_RE.source).test(value)
    || new RegExp(EIN_TEXT_RE.source).test(value)
    || new RegExp(NINE_DIGIT_RE.source).test(value);
}

/** Replaces SSN/EIN patterns in free text with last-four masks. */
export function scrubFreeTextIds(value: string): string {
  return value
    .replace(SSN_TEXT_RE, (match) => maskTaxId(match))
    .replace(EIN_TEXT_RE, (match) => maskTaxId(match))
    .replace(NINE_DIGIT_RE, (match) => maskTaxId(match));
}

function maskSensitiveValue(value: unknown): unknown {
  if (typeof value === 'string') return maskTaxId(value);
  if (typeof value === 'number' && Number.isFinite(value)) return maskTaxId(String(value));
  if (Array.isArray(value)) return value.map((item) => maskSensitiveValue(item));
  return maskArchiveRecord(value);
}

function maskValue(key: string, value: unknown): unknown {
  if (isSensitiveArchiveKey(key)) return maskSensitiveValue(value);
  return maskArchiveRecord(value);
}

function maskObjectRecord(rec: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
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
