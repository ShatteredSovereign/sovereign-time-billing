/**
 * CLI handlers for client-file queries, YoY rollover, and binder archives.
 */
import { fail, parseJsonSafe, readBoundedUtf8 } from '../core/index.ts';
import {
  exportClientBillingArchive,
  listClientBillingFiles,
  listClientYears,
  loadClientBillingStore,
  rolloverClientBillingYear,
  saveClientBillingStore,
  verifyClientBillingArchive,
} from '../client/index.ts';
import { requireFlag, type ParsedCliArgs } from './args.ts';

function parseYear(flags: ReadonlyMap<string, string>, name: string): number {
  const raw = requireFlag(flags, name);
  const year = Number(raw);
  if (!Number.isInteger(year)) fail('INVALID_INPUT', `--${name} must be an integer year`);
  return year;
}

function optionalYear(flags: ReadonlyMap<string, string>, name: string): number | undefined {
  const raw = flags.get(name);
  if (raw === undefined) return undefined;
  const year = Number(raw);
  if (!Number.isInteger(year)) fail('INVALID_INPUT', `--${name} must be an integer year`);
  return year;
}

function handleFiles(args: ParsedCliArgs, dataDir: string): unknown {
  return listClientBillingFiles(loadClientBillingStore(dataDir), requireFlag(args.flags, 'id'));
}

function handleYears(args: ParsedCliArgs, dataDir: string): unknown {
  return listClientYears(loadClientBillingStore(dataDir), requireFlag(args.flags, 'id'));
}

function handleRollover(args: ParsedCliArgs, dataDir: string): unknown {
  const store = loadClientBillingStore(dataDir);
  const targetYear = optionalYear(args.flags, 'target-year');
  const result = rolloverClientBillingYear(store, {
    clientId: requireFlag(args.flags, 'id'),
    sourceYear: parseYear(args.flags, 'source-year'),
    ...(targetYear !== undefined ? { targetYear } : {}),
  });
  saveClientBillingStore(dataDir, result.store);
  return result;
}

function handleArchive(args: ParsedCliArgs, dataDir: string): unknown {
  return exportClientBillingArchive(loadClientBillingStore(dataDir), requireFlag(args.flags, 'id'));
}

function handleVerifyArchive(args: ParsedCliArgs): unknown {
  const raw = parseJsonSafe(readBoundedUtf8(requireFlag(args.flags, 'file')));
  return verifyClientBillingArchive(raw);
}

const FILE_SUBS: ReadonlySet<string> = new Set(['files', 'years', 'rollover', 'archive', 'verify-archive']);

/** True when `stb client <sub>` is a year-file command. */
export function isClientFileSubcommand(sub: string | undefined): boolean {
  return sub !== undefined && FILE_SUBS.has(sub);
}

/** Execute client-file CLI subcommands. */
export function runClientFileCommand(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1];
  if (sub === 'files') return handleFiles(args, dataDir);
  if (sub === 'years') return handleYears(args, dataDir);
  if (sub === 'rollover') return handleRollover(args, dataDir);
  if (sub === 'archive') return handleArchive(args, dataDir);
  if (sub === 'verify-archive') return handleVerifyArchive(args);
  fail('INVALID_INPUT', 'Usage: stb client <add|list|files|years|rollover|archive|verify-archive>');
}
