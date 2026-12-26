/**
 * Masks client tax identifiers before a binder archive leaves the workstation.
 */

const TAX_ID_KEYS: ReadonlySet<string> = new Set(['taxId', 'tin', 'ein', 'ssn']);
const MASK_KEEP = 4;

/** Masks a tax identifier, keeping only the last four visible characters. */
export function maskTaxId(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) return '';
  if (trimmed.length <= MASK_KEEP) return '*'.repeat(trimmed.length);
  return `${'*'.repeat(trimmed.length - MASK_KEEP)}${trimmed.slice(-MASK_KEEP)}`;
}

/** True when a tax identifier still contains an unmasked digit run longer than four. */
export function containsRawTaxId(value: string): boolean {
  const digits = value.replace(/\D/g, '');
  return digits.length > MASK_KEEP && !value.includes('*');
}

function maskValue(key: string, value: unknown): unknown {
  if (typeof value === 'string' && TAX_ID_KEYS.has(key)) return maskTaxId(value);
  return maskArchiveRecord(value);
}

/** Recursively masks tax identifiers on a JSON-like archive payload. */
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
