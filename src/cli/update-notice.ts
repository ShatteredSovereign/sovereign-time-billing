/**
 * Offline build-age hint for zero-telemetry update awareness.
 * Emits one stderr line only on interactive TTY when build is > 90 days old.
 */

export const TOOL_RELEASE_DATE = '2026-12-25';
export const BUILD_AGE_HINT_DAYS = 90;

const MS_PER_DAY = 86_400_000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Data contract for BuildAgeHintInput. */
export interface BuildAgeHintInput {
  readonly toolName: string;
  readonly version: string;
  readonly releaseDate: string;
  readonly now: Date;
  readonly isStderrTty: boolean;
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string | undefined>>;
}

/** Parse strict YYYY-MM-DD as UTC midnight, or null if malformed/impossible. */
export function parseIsoDateUtc(value: string): number | null {
  const match = ISO_DATE_RE.exec(value);
  if (match === null) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const ms = Date.UTC(y, m - 1, d);
  const back = new Date(ms);
  const ok = back.getUTCFullYear() === y && back.getUTCMonth() === m - 1 && back.getUTCDate() === d;
  return ok ? ms : null;
}

/** Whole UTC days elapsed from releaseDate to now, or null if invalid. */
export function buildAgeDays(releaseDate: string, now: Date): number | null {
  const rel = parseIsoDateUtc(releaseDate);
  const nowMs = now.getTime();
  if (rel === null || !Number.isFinite(nowMs)) return null;
  return Math.floor((nowMs - rel) / MS_PER_DAY);
}

function isTruthy(val: string | undefined): boolean {
  return val !== undefined && val !== '' && val !== '0' && val.toLowerCase() !== 'false';
}

function hasSuppressedFlag(argv: readonly string[]): boolean {
  return argv.some((a, i) => a === '--json' || a === '--quiet' || a === '--format=json' || (a === '--format' && argv[i + 1] === 'json'));
}

/** True when output conditions forbid emitting the offline age hint. */
export function isAgeHintSuppressed(input: Pick<BuildAgeHintInput, 'isStderrTty' | 'argv' | 'env'>): boolean {
  if (!input.isStderrTty) return true;
  if (isTruthy(input.env['CI']) || isTruthy(input.env['NO_UPDATE_NOTIFIER'])) return true;
  return hasSuppressedFlag(input.argv);
}

/** Build the single-line offline age hint, or null when silent. */
export function buildAgeHintLine(input: BuildAgeHintInput): string | null {
  if (isAgeHintSuppressed(input)) return null;
  const age = buildAgeDays(input.releaseDate, input.now);
  if (age === null || age <= BUILD_AGE_HINT_DAYS) return null;
  return `Note: ${input.toolName} ${input.version} is over ${BUILD_AGE_HINT_DAYS} days old. Run "${input.toolName} check-update" to check npm.`;
}

export { renderSupportInfoFromParsed, SUPPORT_INFO_HELP } from './support-info-cli.ts';
export { BILLING_HELP, renderBillingFromParsed } from './billing-cli.ts';
export { LICENSE_HELP, runLicenseCommand } from './license-command.ts';
