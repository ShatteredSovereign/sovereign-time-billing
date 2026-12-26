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
  'routingnumber',
  'accountnumber',
  'bankrouting',
  'bankaccount',
  'bankroutingnumber',
  'bankaccountnumber',
  'abarouting',
  'abaroutingnumber',
  'abanumber',
]);
const MASK_KEEP = 4;

function normalizeSensitiveKey(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, '');
}

/** True when a field name is a tax identifier or bank routing/account number. */
export function isSensitiveArchiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(normalizeSensitiveKey(key));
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

function maskSensitiveValue(value: unknown): unknown {
  if (typeof value === 'string') return maskTaxId(value);
  if (typeof value === 'number' && Number.isFinite(value)) return maskTaxId(String(value));
  return maskArchiveRecord(value);
}

function maskValue(key: string, value: unknown): unknown {
  if (isSensitiveArchiveKey(key)) return maskSensitiveValue(value);
  return maskArchiveRecord(value);
}

/** Recursively masks tax and banking identifiers on a JSON-like archive payload. */
export function maskArchiveRecord(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => maskArchiveRecord(item));
  if (typeof value !== 'object' || value === null) return value;
  const rec = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(rec)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    out[key] = maskValue(key, rec[key]);
  }
  return out;
}
