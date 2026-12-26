/**
 * CLI handlers for review queue, paid-time reconciliation, carve-out, adjustment, and idle/runaway resolution.
 */
import { fail } from '../core/index.ts';
import {
  adjustBilledTime,
  buildReviewQueueSummary,
  carveOutTimeEntry,
  computePaidTimeReconciliation,
  loadLedger,
  resolveIdleGap,
  resolveRunawayEntry,
  saveLedger,
  transitionTimeReviewState,
  type IdleResolutionAction,
  type RunawayResolutionAction,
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

type ReviewHandler = (args: CliArgsLike, baseDir: string) => unknown;

const REVIEW_HANDLERS: ReadonlyMap<string, ReviewHandler> = new Map<string, ReviewHandler>([
  ['queue', (_args, baseDir) => buildReviewQueueSummary(loadLedger(resolveModuleDataDir(baseDir)))],
  ['reconcile', (_args, baseDir) => computePaidTimeReconciliation(loadLedger(resolveModuleDataDir(baseDir)))],
  ['approve', (args, baseDir) => {
    const ctx = createStandaloneContext('Standalone', new Date().getUTCFullYear());
    return withLedger(baseDir, (l) => transitionTimeReviewState(l, req(args.flags, 'id'), 'approved', ctx));
  }],
  ['carve', (args, baseDir) => withLedger(baseDir, (l) => carveOutTimeEntry(l, {
    entryId: req(args.flags, 'id'), cutStartIso: req(args.flags, 'start'), cutEndIso: req(args.flags, 'end'),
    targetEngagementId: args.flags.get('engagement') ?? null, description: req(args.flags, 'desc'), reason: req(args.flags, 'reason'),
  }))],
  ['adjust', (args, baseDir) => withLedger(baseDir, (l) => adjustBilledTime(l, {
    entryId: req(args.flags, 'id'), billedMinutes: Number(req(args.flags, 'minutes')), reason: req(args.flags, 'reason'),
  }))],
  ['resolve', (args, baseDir) => {
    const minsFlag = args.flags.get('minutes');
    return withLedger(baseDir, (l) => resolveRunawayEntry(l, {
      entryId: req(args.flags, 'id'), action: req(args.flags, 'action') as RunawayResolutionAction,
      ...(minsFlag !== undefined ? { trimMinutes: Number(minsFlag) } : {}),
      targetEngagementId: args.flags.get('engagement') ?? null, reason: req(args.flags, 'reason'),
    }));
  }],
  ['idle-resolve', (args, baseDir) => {
    const desc = args.flags.get('desc');
    const reason = args.flags.get('reason');
    return withLedger(baseDir, (l) => resolveIdleGap(l, {
      promptId: req(args.flags, 'id'), action: req(args.flags, 'action') as IdleResolutionAction,
      targetEngagementId: args.flags.get('engagement') ?? null,
      ...(desc !== undefined ? { description: desc } : {}),
      ...(reason !== undefined ? { reason } : {}),
    }));
  }],
]);

/** Dispatch "stb review <queue|reconcile|approve|carve|adjust|resolve|idle-resolve>". */
export function runReviewCommand(args: CliArgsLike, baseDir: string): unknown {
  const fn = REVIEW_HANDLERS.get(args.positionals[1] ?? '');
  if (fn === undefined) fail('INVALID_INPUT', 'Usage: stb review <queue|reconcile|approve|carve|adjust|resolve|idle-resolve>');
  return fn(args, baseDir);
}
