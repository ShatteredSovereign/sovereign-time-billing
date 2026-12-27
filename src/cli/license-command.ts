/**
 * `stb license status|activate|deactivate`: offline Ed25519, zero phone-home.
 * Status output reports the key fingerprint only and never prints email or the raw key.
 */
import { existsSync } from 'node:fs';
import { fail } from '../core/index.ts';
import { resolveModuleDataDir } from '../module-contract/index.ts';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import {
  activateLicenseKey,
  deactivateLicenseKey,
  getActiveLicenseStatus,
  type ActiveLicenseStatus,
} from '../support/license-store.ts';
import { readLicenseKeyFile } from '../support/support-info.ts';
import type { ParsedCliArgs } from './args.ts';

const LICENSE_ACTIONS: ReadonlySet<string> = new Set(['status', 'activate', 'deactivate']);

/** I/O used by the license command, including optional stdin for `--stdin`. */
export interface LicenseCliIo {
  readonly stdout: (text: string) => void;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly readStdin?: () => Promise<string>;
}

function resolveDataDir(flags: ReadonlyMap<string, string>): string {
  return resolveModuleDataDir(flags.get('data-dir') ?? '.sovereign-time-billing');
}

function publicKeyOf(flags: ReadonlyMap<string, string>, env: LicenseCliIo['env']): string | null {
  return resolveLicensePublicKey(flags.get('public-key-file'), env?.['SOVEREIGN_LICENSE_PUBLIC_KEY']);
}

function requirePublicKey(flags: ReadonlyMap<string, string>, env: LicenseCliIo['env']): string {
  const key = publicKeyOf(flags, env);
  if (key === null) fail('INVALID_INPUT', 'Ed25519 license public key is required.');
  return key;
}

function looksLikeKeyPath(value: string): boolean {
  return !value.startsWith('SOV1.') && existsSync(value);
}

function keyFromFileFlag(flags: ReadonlyMap<string, string>): string | undefined {
  const path = flags.get('file') ?? flags.get('license-file');
  if (path === undefined) return undefined;
  const text = readLicenseKeyFile(path);
  if (text === undefined) fail('INVALID_INPUT', 'License key file is missing or unreadable.');
  return text;
}

function keyFromNamedValue(raw: string | undefined): string | undefined {
  const value = raw?.trim() ?? '';
  if (value === '') return undefined;
  if (!looksLikeKeyPath(value)) return value;
  const fromPath = readLicenseKeyFile(value);
  if (fromPath === undefined) fail('INVALID_INPUT', 'License key file is missing or unreadable.');
  return fromPath;
}

async function readStdinKey(io: LicenseCliIo): Promise<string | undefined> {
  if (io.readStdin !== undefined) {
    const text = (await io.readStdin()).trim();
    return text === '' ? undefined : text;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text === '' ? undefined : text;
}

async function licenseKeyFromArgs(args: ParsedCliArgs, io: LicenseCliIo): Promise<string> {
  const positional = args.positionals[2];
  const fromStdin = args.bools.has('stdin') ? await readStdinKey(io) : undefined;
  const key = keyFromNamedValue(args.flags.get('key')) ?? keyFromNamedValue(positional) ?? keyFromFileFlag(args.flags) ?? fromStdin;
  if (key !== undefined) return key;
  fail('INVALID_INPUT', 'Usage: stb license activate <key-or-file> [--key <key>] [--file <path>] [--license-file <path>] [--stdin]');
}

function licenseAction(args: ParsedCliArgs): string {
  const action = args.positionals[1] ?? 'status';
  if (!LICENSE_ACTIONS.has(action)) {
    fail('INVALID_INPUT', 'Usage: stb license status | stb license activate <key-or-file> | stb license deactivate');
  }
  return action;
}

function printStatus(io: LicenseCliIo, status: ActiveLicenseStatus): number {
  io.stdout(`${JSON.stringify(status, null, 2)}\n`);
  return 0;
}

async function runActivate(args: ParsedCliArgs, io: LicenseCliIo): Promise<number> {
  const licenseKey = await licenseKeyFromArgs(args, io);
  return printStatus(io, activateLicenseKey(resolveDataDir(args.flags), licenseKey, requirePublicKey(args.flags, io.env)));
}

/** Dispatches `stb license status`, `activate`, and `deactivate`. */
export async function runLicenseCommand(args: ParsedCliArgs, io: LicenseCliIo): Promise<number> {
  const action = licenseAction(args);
  const dir = resolveDataDir(args.flags);
  if (action === 'status') {
    return printStatus(io, getActiveLicenseStatus(dir, publicKeyOf(args.flags, io.env), args.flags.get('as-of')));
  }
  if (action === 'deactivate') return printStatus(io, deactivateLicenseKey(dir));
  return await runActivate(args, io);
}

export const LICENSE_HELP =
  '  license <status|activate|deactivate>  Offline SOV1 activation [--key <SOV1>] [--file <path>] [--license-file <path>] [--stdin] [--public-key-file <path>]';
