/**
 * CLI handlers for recurring retainers, analytics exports, and three-way trust reconciliation.
 */
import { fail, parseMoneyToCents } from '../core/index.ts';
import {
  addEvergreenRetainer,
  addRecurringFee,
  billDueRecurringFees,
  computeFirmAnalytics,
  computeProgressBillingStatus,
  computeThreeWayTrustReconciliation,
  exportFirmAnalytics,
  exportThreeWayTrustReconciliation,
  fulfillReplenishmentRequest,
  invoiceReplenishmentRequest,
  loadLedger,
  recordTrustBankStatement,
  resolveActor,
  requirePrivileged,
  saveLedger,
  scanEvergreenReplenishment,
  setProgressBudget,
  setRecurringFeeStatus,
  type RecurringCadence,
  type RecurringFeeKind,
  type RecurringFeeStatus,
  type ReportExportFormat,
  type TimeBillingLedger,
} from '../domain/index.ts';
import { createStandaloneContext, resolveModuleDataDir } from '../module-contract/index.ts';
import { requireFlag, type ParsedCliArgs } from './args.ts';

type PracticeHandler = (args: ParsedCliArgs, dataDir: string) => unknown;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function reportFormat(args: ParsedCliArgs): ReportExportFormat {
  if (args.bools.has('html')) return 'html';
  if (args.bools.has('csv')) return 'csv';
  return 'json';
}

function withLedger<T>(dataDir: string, fn: (ledger: TimeBillingLedger) => T): T {
  const ledger = loadLedger(dataDir);
  const res = fn(ledger);
  saveLedger(dataDir, ledger);
  return res;
}

function enforcePrivilegedIfSeated(ledger: TimeBillingLedger, args: ParsedCliArgs, resource: string): void {
  if (ledger.accessSeats.length === 0 && !args.flags.has('seat')) return;
  const actor = resolveActor(ledger, { seatId: args.flags.get('seat') ?? '', workstation: args.flags.get('workstation') }, resource);
  requirePrivileged(ledger, actor, resource);
}

function dispatchSub(
  handlers: ReadonlyMap<string, PracticeHandler>,
  args: ParsedCliArgs,
  dataDir: string,
  usage: string,
): unknown {
  const fn = handlers.get(args.positionals[1] ?? '');
  if (fn === undefined) fail('INVALID_INPUT', usage);
  return fn(args, dataDir);
}

const RETAINER_HANDLERS: ReadonlyMap<string, PracticeHandler> = new Map<string, PracticeHandler>([
  ['list', (_args, dataDir) => loadLedger(dataDir).recurringFees],
  ['add', (args, dataDir) => withLedger(dataDir, (l) => addRecurringFee(l, {
    id: requireFlag(args.flags, 'id'), clientId: requireFlag(args.flags, 'client'),
    engagementId: requireFlag(args.flags, 'engagement'),
    kind: (args.flags.get('kind') ?? 'retainer') as RecurringFeeKind,
    cadence: (args.flags.get('cadence') ?? 'monthly') as RecurringCadence,
    amountCents: parseMoneyToCents(requireFlag(args.flags, 'amount')),
    startDate: args.flags.get('date') ?? today(),
  }))],
  ['status', (args, dataDir) => withLedger(dataDir, (l) => setRecurringFeeStatus(
    l, requireFlag(args.flags, 'id'), requireFlag(args.flags, 'status') as RecurringFeeStatus,
  ))],
  ['bill', (args, dataDir) => {
    const asOf = args.flags.get('as-of') ?? today();
    return withLedger(dataDir, (l) => billDueRecurringFees(l, asOf, args.flags.get('due') ?? asOf, createStandaloneContext()));
  }],
]);

const EVERGREEN_HANDLERS: ReadonlyMap<string, PracticeHandler> = new Map<string, PracticeHandler>([
  ['list', (_args, dataDir) => loadLedger(dataDir).evergreenRetainers],
  ['requests', (_args, dataDir) => loadLedger(dataDir).replenishmentRequests],
  ['add', (args, dataDir) => withLedger(dataDir, (l) => addEvergreenRetainer(l, {
    id: requireFlag(args.flags, 'id'), clientId: requireFlag(args.flags, 'client'),
    engagementId: requireFlag(args.flags, 'engagement'),
    floorCents: parseMoneyToCents(requireFlag(args.flags, 'floor')),
    replenishToCents: parseMoneyToCents(requireFlag(args.flags, 'replenish-to')),
  }))],
  ['scan', (args, dataDir) => withLedger(dataDir, (l) => scanEvergreenReplenishment(l, args.flags.get('as-of') ?? today()))],
  ['invoice', (args, dataDir) => withLedger(dataDir, (l) => invoiceReplenishmentRequest(l, {
    requestId: requireFlag(args.flags, 'id'), date: args.flags.get('date') ?? today(),
    dueDate: args.flags.get('due') ?? args.flags.get('date') ?? today(),
  }, createStandaloneContext()))],
  ['fulfill', (args, dataDir) => withLedger(dataDir, (l) => fulfillReplenishmentRequest(l, {
    requestId: requireFlag(args.flags, 'id'), date: args.flags.get('date') ?? today(),
    reference: args.flags.get('ref') ?? `RP-${requireFlag(args.flags, 'id')}`,
  }, createStandaloneContext()))],
]);

const PROGRESS_HANDLERS: ReadonlyMap<string, PracticeHandler> = new Map<string, PracticeHandler>([
  ['status', (args, dataDir) => computeProgressBillingStatus(loadLedger(dataDir), requireFlag(args.flags, 'engagement'))],
  ['budget', (args, dataDir) => withLedger(dataDir, (l) => setProgressBudget(l, {
    engagementId: requireFlag(args.flags, 'engagement'),
    budgetCents: parseMoneyToCents(requireFlag(args.flags, 'budget')),
    budgetMinutes: Number(args.flags.get('minutes') ?? '0'),
  }))],
]);

function handleAnalytics(args: ParsedCliArgs, dataDir: string): unknown {
  const ledger = loadLedger(dataDir);
  enforcePrivilegedIfSeated(ledger, args, 'analytics');
  saveLedger(dataDir, ledger);
  const asOf = args.flags.get('as-of') ?? today();
  const format = reportFormat(args);
  if (format === 'json') return computeFirmAnalytics(ledger, asOf);
  return exportFirmAnalytics(ledger, asOf, format);
}

function handleTrustStatement(args: ParsedCliArgs, dataDir: string): unknown {
  return withLedger(dataDir, (l) => recordTrustBankStatement(l, {
    id: requireFlag(args.flags, 'id'),
    statementDate: args.flags.get('date') ?? today(),
    statementBalanceCents: parseMoneyToCents(requireFlag(args.flags, 'balance')),
    depositsInTransitCents: parseMoneyToCents(args.flags.get('dit') ?? '0'),
    outstandingChecksCents: parseMoneyToCents(args.flags.get('outstanding') ?? '0'),
  }));
}

function handleTrustReconcile(args: ParsedCliArgs, dataDir: string): unknown {
  const ledger = loadLedger(dataDir);
  enforcePrivilegedIfSeated(ledger, args, 'trust-reconcile');
  saveLedger(dataDir, ledger);
  const statementId = requireFlag(args.flags, 'id');
  const report = computeThreeWayTrustReconciliation(ledger, statementId);
  if (!report.balanced) {
    fail(
      'TRUST_OUT_OF_BALANCE',
      `Three-way trust reconciliation out of balance as of ${report.statementDate}: adjusted bank ${report.adjustedBankBalanceCents}, book ${report.trustBookLedgerBalanceCents}, subledgers ${report.clientSubledgerSumCents}, bank-book variance ${report.bankVsBookVarianceCents}, book-subledger variance ${report.bookVsSubledgerVarianceCents}`,
    );
  }
  const format = reportFormat(args);
  if (format === 'json') return report;
  return exportThreeWayTrustReconciliation(ledger, statementId, format);
}

function handleTrustPractice(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1];
  if (sub === 'statement') return handleTrustStatement(args, dataDir);
  if (sub === 'reconcile') return handleTrustReconcile(args, dataDir);
  return null;
}

const PRACTICE_HANDLERS: ReadonlyMap<string, PracticeHandler> = new Map<string, PracticeHandler>([
  ['retainer', (args, dataDir) => dispatchSub(RETAINER_HANDLERS, args, dataDir, 'Usage: stb retainer <add|list|bill|status>')],
  ['evergreen', (args, dataDir) => dispatchSub(EVERGREEN_HANDLERS, args, dataDir, 'Usage: stb evergreen <add|list|scan|invoice|fulfill|requests>')],
  ['progress', (args, dataDir) => dispatchSub(PROGRESS_HANDLERS, args, dataDir, 'Usage: stb progress <budget|status>')],
  ['analytics', handleAnalytics],
]);

/** Execute practice CLI commands; returns payload or null if unhandled. */
export function runPracticeCommand(cmd: string, args: ParsedCliArgs, baseDir: string): unknown {
  const dataDir = resolveModuleDataDir(baseDir);
  if (cmd === 'trust') return handleTrustPractice(args, dataDir);
  const handler = PRACTICE_HANDLERS.get(cmd);
  if (handler === undefined) return null;
  return handler(args, dataDir);
}
