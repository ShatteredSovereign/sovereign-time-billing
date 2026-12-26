/**
 * CLI command handlers for WIP, invoicing, payments, AR aging, trust/IOLTA, and GL export.
 */
import { fail, parseMoneyToCents } from '../core/index.ts';
import {
  approveInvoice,
  batchGenerateInvoices,
  computeArAging,
  computeStaffMetrics,
  exportGlJournalCsv,
  generateEngagementInvoice,
  generateGlJournalEntries,
  getClientTrustBalanceCents,
  getEngagementWip,
  loadLedger,
  recordPayment,
  recordTrustDeposit,
  saveLedger,
  transferTrustToOperating,
  type PaymentRecord,
} from '../domain/index.ts';
import { createStandaloneContext, resolveModuleDataDir } from '../module-contract/index.ts';
import { requireFlag, type ParsedCliArgs } from './args.ts';

type BillingHandler = (args: ParsedCliArgs, dataDir: string) => unknown;

const BILLING_HANDLERS: ReadonlyMap<string, BillingHandler> = new Map([
  ['wip', handleWip],
  ['invoice', handleInvoice],
  ['payment', handlePayment],
  ['aging', handleAging],
  ['trust', handleTrust],
  ['gl-export', handleGlExport],
]);

/** Execute billing, WIP, trust, and GL export commands; returns output payload or null. */
export function runBillingCommand(cmd: string, args: ParsedCliArgs, baseDir: string): unknown {
  const handler = BILLING_HANDLERS.get(cmd);
  if (handler === undefined) return null;
  return handler(args, resolveModuleDataDir(baseDir));
}

function handleAging(args: ParsedCliArgs, dataDir: string): unknown {
  const ledger = loadLedger(dataDir);
  return computeArAging(ledger, args.flags.get('as-of') ?? new Date().toISOString().slice(0, 10));
}

function handleGlExport(args: ParsedCliArgs, dataDir: string): unknown {
  const entries = generateGlJournalEntries(loadLedger(dataDir));
  return args.bools.has('csv') ? exportGlJournalCsv(entries) : entries;
}

function handleWip(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1] ?? 'summary';
  const ledger = loadLedger(dataDir);
  if (sub === 'staff') return computeStaffMetrics(ledger);
  if (sub === 'summary') {
    const engId = args.flags.get('engagement');
    return engId !== undefined ? getEngagementWip(ledger, engId) : ledger.engagements.map((e) => getEngagementWip(ledger, e.id));
  }
  fail('INVALID_INPUT', 'Usage: stb wip <summary|staff>');
}

function handleInvoice(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1];
  const ledger = loadLedger(dataDir);
  const ctx = createStandaloneContext();
  const today = new Date().toISOString().slice(0, 10);
  const date = args.flags.get('date') ?? today;
  const due = args.flags.get('due') ?? today;
  if (sub === 'list') return ledger.invoices;
  if (sub === 'create') {
    const inv = generateEngagementInvoice(ledger, { engagementId: requireFlag(args.flags, 'engagement'), issueDate: date, dueDate: due }, ctx);
    saveLedger(dataDir, ledger);
    return inv;
  }
  if (sub === 'batch') {
    const invs = batchGenerateInvoices(ledger, date, due, ctx);
    saveLedger(dataDir, ledger);
    return invs;
  }
  if (sub === 'approve') {
    const inv = approveInvoice(ledger, requireFlag(args.flags, 'id'), ctx);
    saveLedger(dataDir, ledger);
    return inv;
  }
  fail('INVALID_INPUT', 'Usage: stb invoice <create|batch|approve|list>');
}

function handlePayment(args: ParsedCliArgs, dataDir: string): unknown {
  if (args.positionals[1] !== 'record') {
    fail('INVALID_INPUT', 'Usage: stb payment record --invoice <id> --amount <amt> --ref <ref>');
  }
  const ledger = loadLedger(dataDir);
  const pay = recordPayment(
    ledger,
    {
      invoiceId: requireFlag(args.flags, 'invoice'),
      date: args.flags.get('date') ?? new Date().toISOString().slice(0, 10),
      amountCents: parseMoneyToCents(requireFlag(args.flags, 'amount')),
      method: (args.flags.get('method') ?? 'ach') as PaymentRecord['method'],
      reference: requireFlag(args.flags, 'ref'),
    },
    createStandaloneContext(),
  );
  saveLedger(dataDir, ledger);
  return pay;
}

function handleTrust(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1];
  const ledger = loadLedger(dataDir);
  const ctx = createStandaloneContext();
  const date = args.flags.get('date') ?? new Date().toISOString().slice(0, 10);
  if (sub === 'balance') {
    const clientId = requireFlag(args.flags, 'client');
    return { clientId, balanceCents: getClientTrustBalanceCents(ledger, clientId) };
  }
  if (sub === 'deposit') {
    const tx = recordTrustDeposit(
      ledger,
      { clientId: requireFlag(args.flags, 'client'), date, amountCents: parseMoneyToCents(requireFlag(args.flags, 'amount')), reference: requireFlag(args.flags, 'ref'), memo: args.flags.get('memo') ?? 'Client retainer deposit' },
      ctx,
    );
    saveLedger(dataDir, ledger);
    return tx;
  }
  if (sub === 'transfer') {
    const tx = transferTrustToOperating(
      ledger,
      { clientId: requireFlag(args.flags, 'client'), invoiceId: requireFlag(args.flags, 'invoice'), date, amountCents: parseMoneyToCents(requireFlag(args.flags, 'amount')), reference: requireFlag(args.flags, 'ref') },
      ctx,
    );
    saveLedger(dataDir, ledger);
    return tx;
  }
  fail('INVALID_INPUT', 'Usage: stb trust <deposit|transfer|balance>');
}
