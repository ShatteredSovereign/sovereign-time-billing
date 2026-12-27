/**
 * EIN/TIN masking for logs, errors, CLI output, and the local UI.
 * Visible form is always `**-***XXXX` using the last four digits.
 */

const MASKED_EMPTY = '**-***';

/** Extract decimal digits from a tax identifier. */
export function taxIdDigits(value: string): string {
  return value.replace(/\D/g, '');
}

/** Mask an EIN/TIN/SSN to `**-***XXXX`. Short values mask completely. */
export function maskEinTin(value: string): string {
  const digits = taxIdDigits(value);
  if (digits.length < 4) return MASKED_EMPTY;
  return `**-***${digits.slice(-4)}`;
}

/** Replace raw EIN/TIN/SSN patterns in free text with `**-***XXXX`. */
export function redactEinTinText(text: string): string {
  return text
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, (match) => maskEinTin(match))
    .replace(/\b\d{2}-\d{7}\b/g, (match) => maskEinTin(match))
    .replace(/\b\d{9}\b/g, (match) => maskEinTin(match));
}
