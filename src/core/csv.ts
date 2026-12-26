/**
 * RFC-4180 CSV encoder with spreadsheet formula-injection neutralization (FM-016).
 */

const FORMULA_LEAD_RE = /^[\s]*[=+\-@\t\r]/;

/** Neutralize leading formula triggers (=, +, -, @, tab, CR) even after leading whitespace. */
export function neutralizeCsvCell(raw: string): string {
  if (FORMULA_LEAD_RE.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

/** Escape a single CSV cell per RFC-4180 after formula neutralization. */
export function formatCsvCell(value: string | number | boolean): string {
  const safe = neutralizeCsvCell(String(value));
  if (safe.includes(',') || safe.includes('"') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

/** Encode headers and rows as a complete RFC-4180 CSV string with LF line endings. */
export function encodeCsv(
  headers: readonly string[],
  rows: readonly (readonly (string | number | boolean)[])[],
): string {
  const lines: string[] = [headers.map((h) => formatCsvCell(h)).join(',')];
  for (const row of rows) {
    lines.push(row.map((cell) => formatCsvCell(cell)).join(','));
  }
  return `${lines.join('\n')}\n`;
}
