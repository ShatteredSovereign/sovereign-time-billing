/**
 * CLI handlers for shared entity-profile.json import and display.
 */
import { fail } from '../core/index.ts';
import { loadLedger } from '../domain/index.ts';
import { resolveModuleDataDir } from '../module-contract/index.ts';
import { importFirmEntityProfile, maskedFirmProfile } from '../support/entity-profile-apply.ts';
import type { ParsedCliArgs } from './args.ts';

function profilePath(args: ParsedCliArgs): string {
  const positional = args.positionals[2];
  if (positional !== undefined && positional.trim() !== '') return positional;
  const flag = args.flags.get('entity-profile') ?? args.flags.get('path');
  if (flag !== undefined && flag.trim() !== '') return flag;
  fail('INVALID_INPUT', 'Usage: stb profile import <path>');
}

/** Execute `stb profile <import|show>`; returns payload or null if unhandled. */
export function runProfileCommand(cmd: string, args: ParsedCliArgs, baseDir: string): unknown {
  if (cmd !== 'profile') return null;
  const dataDir = resolveModuleDataDir(baseDir);
  const sub = args.positionals[1];
  if (sub === 'import') return importFirmEntityProfile(dataDir, profilePath(args));
  if (sub === 'show') return maskedFirmProfile(loadLedger(dataDir));
  fail('INVALID_INPUT', 'Usage: stb profile <import|show>');
}
