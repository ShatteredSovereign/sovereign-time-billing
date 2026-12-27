/**
 * `support-info` CLI command: prints the zero-PII Support Info header for pasting
 * into an email to support@infinitesystems.org. Plain text by default, JSON with `--json`.
 *
 * Optional license input (never printed): `--license-file <path>`, or the
 * `--public-key-file <path>` naming the Ed25519 license public key.
 */
import {
  formatSupportInfoJson,
  formatSupportInfoText,
  getSupportInfo,
  readLicenseKeyFile,
  type SupportInfoOptions,
} from '../support/support-info.ts';

export const SUPPORT_INFO_COMMAND = 'support-info';
export const SUPPORT_INFO_HELP =
  '  support-info [--json] [--license-file <path> --public-key-file <path>]   Print zero-PII Support Info for support email';

/** App-specific inputs for the support-info command. */
export interface SupportInfoCliOptions {
  readonly taxPackVersion: string;
  readonly envPublicKey?: string;
}

function readFlagFile(argv: readonly string[], flag: string): string | undefined {
  const path = flagValue(argv, flag);
  return path === undefined ? undefined : readLicenseKeyFile(path);
}

function flagValue(argv: readonly string[], flag: string): string | undefined {
  const idx = argv.indexOf(flag);
  const value = idx >= 0 ? argv[idx + 1] : undefined;
  return value === undefined || value.startsWith('--') ? undefined : value;
}

/** Renders the command output for the given arguments (arguments after `support-info`). */
export function renderSupportInfoCommand(argv: readonly string[], options: SupportInfoCliOptions): string {
  const licenseKey = readFlagFile(argv, '--license-file');
  const publicKey = readFlagFile(argv, '--public-key-file');
  const infoOptions: SupportInfoOptions = {
    taxPackVersion: options.taxPackVersion,
    ...(options.envPublicKey === undefined ? {} : { envPublicKey: options.envPublicKey }),
    ...(licenseKey === undefined ? {} : { licenseKey }),
    ...(publicKey === undefined ? {} : { publicKey }),
  };
  const info = getSupportInfo(infoOptions);
  return argv.includes('--json') ? formatSupportInfoJson(info) : formatSupportInfoText(info);
}

/** True when argv names the support-info command (also accepts `--support-info`). */
export function isSupportInfoRequest(argv: readonly string[]): boolean {
  return argv[0] === SUPPORT_INFO_COMMAND || argv[0] === '--support-info';
}

/** Parsed CLI arguments subset used to rebuild support-info flags. */
export interface SupportInfoFlagSource {
  readonly flags: ReadonlyMap<string, string>;
  readonly bools: ReadonlySet<string>;
}

/** Rebuilds support-info argv from a parsed CLI argument set (for routers that pre-parse flags). */
export function supportInfoArgsFromParsed(args: SupportInfoFlagSource): string[] {
  const out: string[] = args.bools.has('json') ? ['--json'] : [];
  for (const name of ['license-file', 'public-key-file']) {
    const value = args.flags.get(name);
    if (value !== undefined) out.push(`--${name}`, value);
  }
  return out;
}

/** Renders support-info output from parsed CLI arguments. */
export function renderSupportInfoFromParsed(
  args: SupportInfoFlagSource,
  taxPackVersion: string,
  env: Readonly<Record<string, string | undefined>> = {},
): string {
  const envPublicKey = env['SOVEREIGN_LICENSE_PUBLIC_KEY'];
  return renderSupportInfoCommand(supportInfoArgsFromParsed(args), {
    taxPackVersion,
    ...(envPublicKey === undefined ? {} : { envPublicKey }),
  });
}
