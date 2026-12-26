/**
 * CLI handlers for Owner WIP Billing Workbench (benchmark, view, bill, hold, release, reallocate, realization).
 */
import { fail, parseMoneyToCents } from '../core/index.ts';
import {
  applyOwnerWipBillingAction,
  buildWipWorkbenchRow,
  computeSeparatedRealization,
  loadLedger,
  reallocateTimeEntry,
  saveLedger,
  setEngagementBenchmark,
  setWipHoldState,
  type ScopeStatus,
  type WipAdjustmentReason,
} from '../domain/index.ts';
import { createStandaloneContext, resolveModuleDataDir } from '../module-contract/index.ts';
interface CliArgsLike {
  readonly positionals: readonly string[];
  readonly flags: ReadonlyMap<string, string>;
  readonly bools: ReadonlySet<string>;
}

function req(flags: ReadonlyMap<string, string>, key: string): string {
  const v = flags.get(key);
  if (v === undefined || v.trim().length === 0) fail('INVALID_INPUT', `Missing required flag --${key}`);
  return v;
}

function withLedger<T>(baseDir: string, fn: (ledger: ReturnType<typeof loadLedger>) => T): T {
  const dir = resolveModuleDataDir(baseDir);
  const ledger = loadLedger(dir);
  const res = fn(ledger);
  saveLedger(dir, ledger);
  return res;
}

type WbSubHandler = (args: CliArgsLike, baseDir: string) => unknown;

const WB_HANDLERS: ReadonlyMap<string, WbSubHandler> = new Map<string, WbSubHandler>([
  ['view', (args, baseDir) => buildWipWorkbenchRow(loadLedger(resolveModuleDataDir(baseDir)), req(args.flags, 'engagement'), args.flags.get('as-of'))],
  ['realization', (args, baseDir) => computeSeparatedRealization(loadLedger(resolveModuleDataDir(baseDir)), args.flags.get('engagement'))],
  ['benchmark', (args, baseDir) => withLedger(baseDir, (l) => setEngagementBenchmark(l, {
    engagementId: req(args.flags, 'engagement'),
    priorYearMinutes: Number(req(args.flags, 'prior-minutes')),
    priorYearBilledCents: parseMoneyToCents(req(args.flags, 'prior-billed')),
    annualAdjustmentPct: args.flags.has('annual-pct') ? Number(args.flags.get('annual-pct')) : 0,
    scopeStatus: (args.flags.get('scope') ?? 'same_scope') as ScopeStatus,
    scopeChangeNote: args.flags.get('note') ?? '',
  }))],
  ['bill', (args, baseDir) => {
    const ctx = createStandaloneContext('Standalone', new Date().getUTCFullYear());
    const amt = args.flags.get('amount');
    const mins = args.flags.get('minutes');
    return withLedger(baseDir, (l) => applyOwnerWipBillingAction(l, {
      engagementId: req(args.flags, 'engagement'), date: req(args.flags, 'date'),
      mode: (args.flags.get('mode') ?? 'match_prior_year') as 'target_amount' | 'target_minutes' | 'match_prior_year',
      ...(amt !== undefined ? { targetBilledCents: parseMoneyToCents(amt) } : {}),
      ...(mins !== undefined ? { targetBilledMinutes: Number(mins) } : {}),
      reason: (args.flags.get('reason') ?? 'partner-discretion') as WipAdjustmentReason,
      memo: req(args.flags, 'memo'),
    }, ctx));
  }],
  ['hold', (args, baseDir) => {
    const ctx = createStandaloneContext('Standalone', new Date().getUTCFullYear());
    const ids = req(args.flags, 'ids').split(',').map((s) => s.trim()).filter((s) => s.length > 0);
    return withLedger(baseDir, (l) => setWipHoldState(l, ids, true, ctx));
  }],
  ['release', (args, baseDir) => {
    const ctx = createStandaloneContext('Standalone', new Date().getUTCFullYear());
    const ids = req(args.flags, 'ids').split(',').map((s) => s.trim()).filter((s) => s.length > 0);
    return withLedger(baseDir, (l) => setWipHoldState(l, ids, false, ctx));
  }],
  ['reallocate', (args, baseDir) => {
    const ctx = createStandaloneContext('Standalone', new Date().getUTCFullYear());
    const start = args.flags.get('start');
    const end = args.flags.get('end');
    const desc = args.flags.get('desc');
    return withLedger(baseDir, (l) => reallocateTimeEntry(l, {
      entryId: req(args.flags, 'id'),
      targetEngagementId: args.flags.get('engagement') ?? null,
      targetBillingCodeId: args.flags.get('code') ?? null,
      ...(start !== undefined ? { cutStartIso: start } : {}),
      ...(end !== undefined ? { cutEndIso: end } : {}),
      ...(desc !== undefined ? { description: desc } : {}),
      reason: req(args.flags, 'reason'),
    }, ctx));
  }],
]);

/** Dispatch "stb workbench <benchmark|view|bill|hold|release|reallocate|realization>". */
export function runWorkbenchCommand(args: CliArgsLike, baseDir: string): unknown {
  const fn = WB_HANDLERS.get(args.positionals[1] ?? '');
  if (fn === undefined) fail('INVALID_INPUT', 'Usage: stb workbench <benchmark|view|bill|hold|release|reallocate|realization>');
  return fn(args, baseDir);
}
