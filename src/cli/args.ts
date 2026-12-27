/**
 * Minimal deterministic CLI argument parser (ReadonlyMap-backed, FM-026).
 */
import { fail } from '../core/index.ts';

/** Data contract for ParsedCliArgs. */
export interface ParsedCliArgs {
  readonly positionals: readonly string[];
  readonly flags: ReadonlyMap<string, string>;
  readonly bools: ReadonlySet<string>;
}

interface ParseState {
  readonly argv: readonly string[];
  readonly flags: Map<string, string>;
  readonly bools: Set<string>;
}

const BOOL_FLAGS: ReadonlySet<string> = new Set(['json', 'help', 'version', 'non-billable', 'csv', 'html', 'export', 'strict', 'dismiss', 'open', 'no-open', 'stdin']);

/** Parse argv into positionals, string flags, and boolean flags. */
export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const state: ParseState = { argv, flags: new Map(), bools: new Set() };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) continue;
    if (token === '-h') state.bools.add('help');
    else if (token === '-v') state.bools.add('version');
    else if (token.startsWith('--')) i = parseLongFlag(state, i, token.slice(2));
    else positionals.push(token);
  }
  return { positionals, flags: state.flags, bools: state.bools };
}

function parseLongFlag(state: ParseState, index: number, body: string): number {
  const eq = body.indexOf('=');
  if (eq >= 0) {
    state.flags.set(body.slice(0, eq), body.slice(eq + 1));
    return index;
  }
  if (BOOL_FLAGS.has(body)) {
    state.bools.add(body);
    return index;
  }
  const next = state.argv[index + 1];
  if (next === undefined || next.startsWith('--')) {
    fail('INVALID_INPUT', `Flag --${body} requires a value`);
  }
  state.flags.set(body, next);
  return index + 1;
}

/** Read a required string flag or fail closed. */
export function requireFlag(flags: ReadonlyMap<string, string>, name: string): string {
  const val = flags.get(name);
  if (val === undefined || val.trim() === '') {
    fail('INVALID_INPUT', `Missing required flag: --${name}`);
  }
  return val;
}
