/**
 * EIN/TIN and state-account masking for logs, errors, CLI output, and the local UI.
 * EIN/TIN visible form is `**-***XXXX`. State accounts use `****XXXX`.
 */

const MASKED_EMPTY = '**-***';
const EIN_HYPHEN_RE = /^\d{2}-\d{7}$/;
const EIN_DIGITS_RE = /^\d{9}$/;
const KEEP = 4;

/** Extract decimal digits from a tax identifier. */
export function taxIdDigits(value: string): string {
  return value.replace(/\D/g, '');
}

/** True when a value is exactly `NN-NNNNNNN` or nine digits. */
export function isCanonicalEin(value: string): boolean {
  return EIN_HYPHEN_RE.test(value) || EIN_DIGITS_RE.test(value);
}

/** Normalize a canonical EIN/TIN to `XX-XXXXXXX`. */
export function normalizeEin(value: string): string {
  if (EIN_HYPHEN_RE.test(value)) return value;
  return `${value.slice(0, 2)}-${value.slice(2)}`;
}

/** Mask an EIN/TIN/SSN to `**-***XXXX`. Short values mask completely. */
export function maskEinTin(value: string): string {
  const digits = taxIdDigits(value);
  if (digits.length < KEEP) return MASKED_EMPTY;
  return `**-***${digits.slice(-KEEP)}`;
}

/** Mask a state registration or payroll account to `****XXXX`. */
export function maskAccountLast4(value: string): string {
  const trimmed = value.trim();
  if (trimmed === '') return '';
  return `****${trimmed.slice(-KEEP)}`;
}

/** Replace raw EIN/TIN/SSN patterns in free text with `**-***XXXX`. */
export function redactEinTinText(text: string): string {
  return text
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, (match) => maskEinTin(match))
    .replace(/\b\d{2}-\d{7}\b/g, (match) => maskEinTin(match))
    .replace(/\b\d{9}\b/g, (match) => maskEinTin(match));
}
