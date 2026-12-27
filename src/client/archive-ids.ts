/**
 * Identifier masking and free-text leak detection for client-binder archives.
 */

const MASK_KEEP = 4;
const SSN_TEXT_RE = /\b\d{3}[-. ]\d{2}[-. ]\d{4}\b/g;
const EIN_TEXT_RE = /\b\d{2}-\d{7}\b/g;
const TWELVE_DIGIT_RE = /\b\d{12}\b/g;
const NINE_DIGIT_RE = /\b\d{9}\b/g;

/** Mask a state registration or payroll account to `****XXXX`. */
export function maskAccountLast4(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return '';
  return `****${trimmed.slice(-MASK_KEEP)}`;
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

function unmaskedSensitiveText(value: string): boolean {
  if (value.includes('*')) return containsRawTaxId(value);
  return value.trim().length > MASK_KEEP || containsRawTaxId(value);
}

function rawNumericSensitive(value: number): boolean {
  if (!Number.isFinite(value)) return false;
  return String(Math.trunc(Math.abs(value))).replace(/\D/g, '').length > MASK_KEEP;
}

/** True when a sensitive-key leaf still exposes a raw identifier. */
export function containsRawSensitiveValue(value: unknown): boolean {
  if (typeof value === 'string') return unmaskedSensitiveText(value);
  if (typeof value === 'number') return rawNumericSensitive(value);
  return false;
}

function freeTextHit(value: string, source: string): boolean {
  return new RegExp(source).test(value);
}

/** True when free text still embeds a raw SSN, EIN, or 12-digit account pattern. */
export function containsRawSsnOrEin(value: string): boolean {
  return freeTextHit(value, SSN_TEXT_RE.source)
    || freeTextHit(value, EIN_TEXT_RE.source)
    || freeTextHit(value, TWELVE_DIGIT_RE.source)
    || freeTextHit(value, NINE_DIGIT_RE.source);
}

/** Replaces SSN/EIN/account patterns in free text with last-four masks. */
export function scrubFreeTextIds(value: string): string {
  return value
    .replace(SSN_TEXT_RE, (match) => maskTaxId(match))
    .replace(EIN_TEXT_RE, (match) => maskTaxId(match))
    .replace(TWELVE_DIGIT_RE, (match) => maskTaxId(match))
    .replace(NINE_DIGIT_RE, (match) => maskTaxId(match));
}
