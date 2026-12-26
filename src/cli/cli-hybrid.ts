/**
 * CLI handlers for billing codes, business presets, work targets, passive capture, and interruptions.
 */
import { fail, parseMoneyToCents } from '../core/index.ts';
import {
  addBillingCode,
  addWorkTarget,
  applyBusinessPreset,
  approveWorkTarget,
  archiveBillingCode,
  interruptActiveWork,
  listBusinessPresets,
  loadLedger,
  recordActivityHeartbeat,
  recoverCrashedSessions,
  resumeInterruptedWork,
  saveLedger,
  startPassiveSession,
  stopPassiveSession,
  type BillingCodeCategory,
  type BusinessPresetId,
  type WorkTargetKind,
} from '../domain/index.ts';
import { resolveModuleDataDir } from '../module-contract/index.ts';
interface CliArgsLike {
  readonly positionals: readonly string[];
  readonly flags: ReadonlyMap<string, string>;
  readonly bools: ReadonlySet<string>;
}
import { runReviewCommand } from './cli-review.ts';
import { runWorkbenchCommand } from './cli-workbench.ts';

function req(flags: ReadonlyMap<string, string>, key: string): string {
  const v = flags.get(key);
  if (v === undefined || v.trim().length === 0) fail('INVALID_INPUT', `Missing required flag --${key}`);
  return v;
}

function withLedger<T>(baseDir: string, fn: (ledger: ReturnType<typeof loadLedger>, dir: string) => T): T {
  const dir = resolveModuleDataDir(baseDir);
  const ledger = loadLedger(dir);
  const res = fn(ledger, dir);
  saveLedger(dir, ledger);
  return res;
}

type SubHandler = (args: CliArgsLike, baseDir: string) => unknown;

const INTERRUPT_HANDLERS: ReadonlyMap<string, SubHandler> = new Map<string, SubHandler>([
  ['start', (args, baseDir) => {
    const at = args.flags.get('at');
    return withLedger(baseDir, (l) => interruptActiveWork(l, {
      staffId: req(args.flags, 'staff'), engagementId: args.flags.get('engagement') ?? null,
      description: req(args.flags, 'desc'), ...(at !== undefined ? { atIso: at } : {}),
    }));
  }],
  ['resume', (args, baseDir) => withLedger(baseDir, (l) => resumeInterruptedWork(l, req(args.flags, 'staff'), args.flags.get('at')))],
  ['heartbeat', (args, baseDir) => {
    const at = args.flags.get('at');
    return withLedger(baseDir, (l, dir) => recordActivityHeartbeat(l, {
      staffId: req(args.flags, 'staff'), ...(at !== undefined ? { atIso: at } : {}), dataDir: dir,
    }));
  }],
  ['recover', (_args, baseDir) => withLedger(baseDir, (l, dir) => recoverCrashedSessions(l, dir))],
]);

function handleCode(args: CliArgsLike, baseDir: string): unknown {
  const sub = args.positionals[1];
  if (sub === 'list') return loadLedger(resolveModuleDataDir(baseDir)).billingCodes;
  if (sub === 'archive') return withLedger(baseDir, (l) => archiveBillingCode(l, req(args.flags, 'id')));
  if (sub !== 'add') fail('INVALID_INPUT', 'Usage: stb code <add|list|archive>');
  const rateFlag = args.flags.get('rate');
  return withLedger(baseDir, (l) => addBillingCode(l, {
    id: req(args.flags, 'id'), code: req(args.flags, 'code'), name: req(args.flags, 'name'),
    category: (args.flags.get('category') ?? 'billable') as BillingCodeCategory,
    defaultRateCentsPerHour: rateFlag !== undefined ? parseMoneyToCents(rateFlag) : null,
    requireMemo: args.bools.has('require-memo'),
  }));
}

function handlePreset(args: CliArgsLike, baseDir: string): unknown {
  const sub = args.positionals[1];
  if (sub === 'list') return listBusinessPresets();
  if (sub === 'apply') return withLedger(baseDir, (l) => applyBusinessPreset(l, req(args.flags, 'id') as BusinessPresetId));
  fail('INVALID_INPUT', 'Usage: stb preset <list|apply>');
}

function handleTarget(args: CliArgsLike, baseDir: string): unknown {
  const sub = args.positionals[1];
  if (sub === 'list') return loadLedger(resolveModuleDataDir(baseDir)).workTargets;
  if (sub === 'approve') return withLedger(baseDir, (l) => approveWorkTarget(l, req(args.flags, 'id')));
  if (sub !== 'add') fail('INVALID_INPUT', 'Usage: stb target <add|approve|list>');
  return withLedger(baseDir, (l) => addWorkTarget(l, {
    id: req(args.flags, 'id'), engagementId: req(args.flags, 'engagement'),
    kind: (args.flags.get('kind') ?? 'phase') as WorkTargetKind,
    code: req(args.flags, 'code'), name: req(args.flags, 'name'), approved: args.bools.has('approved'),
  }));
}

function handlePassive(args: CliArgsLike, baseDir: string): unknown {
  const sub = args.positionals[1];
  if (sub === 'stop') return withLedger(baseDir, (l) => stopPassiveSession(l, req(args.flags, 'staff'), args.flags.get('at')));
  if (sub !== 'start') fail('INVALID_INPUT', 'Usage: stb passive <start|stop>');
  return withLedger(baseDir, (l) => startPassiveSession(l, {
    staffId: req(args.flags, 'staff'), engagementId: args.flags.get('engagement') ?? null,
    description: req(args.flags, 'desc'), billingCodeId: args.flags.get('code') ?? null,
  }));
}

function handleInterrupt(args: CliArgsLike, baseDir: string): unknown {
  const fn = INTERRUPT_HANDLERS.get(args.positionals[1] ?? '');
  if (fn === undefined) fail('INVALID_INPUT', 'Usage: stb interrupt <start|resume|heartbeat|recover>');
  return fn(args, baseDir);
}

const HYBRID_HANDLERS: ReadonlyMap<string, SubHandler> = new Map<string, SubHandler>([
  ['code', handleCode],
  ['preset', handlePreset],
  ['target', handleTarget],
  ['passive', handlePassive],
  ['interrupt', handleInterrupt],
  ['review', runReviewCommand],
  ['workbench', runWorkbenchCommand],
]);

/** Dispatch hybrid time-capture, code, preset, review, and workbench CLI commands. */
export function runHybridCommand(cmd: string, args: CliArgsLike, baseDir: string): unknown {
  const fn = HYBRID_HANDLERS.get(cmd);
  return fn !== undefined ? fn(args, baseDir) : null;
}

export { enforceLegacyCliScope, runAccessCommand } from './cli-access.ts';
export { runPracticeCommand } from './cli-practice.ts';
