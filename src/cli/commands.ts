/**
 * CLI command handlers for setup, clients, staff, engagements, timers, time & expenses.
 */
import { parseMoneyToCents, fail } from '../core/index.ts';
import {
  addClient,
  addEngagement,
  addExpense,
  addStaff,
  addTimeEntry,
  loadLedger,
  saveLedger,
  startTimer,
  stopTimer,
  type BillingModel,
  type EngagementType,
} from '../domain/index.ts';
import { resolveModuleDataDir, TIME_BILLING_MANIFEST } from '../module-contract/index.ts';
import { clientFieldsFromProfile, importFirmEntityProfile } from '../support/entity-profile-apply.ts';
import { maskEinTin } from '../support/ein-mask.ts';
import { requireFlag, type ParsedCliArgs } from './args.ts';
import { isClientFileSubcommand, runClientFileCommand } from './cli-client-files.ts';
import { runProfileCommand } from './cli-profile.ts';

type CoreHandler = (args: ParsedCliArgs, dataDir: string) => unknown;

const CORE_HANDLERS: ReadonlyMap<string, CoreHandler> = new Map([
  ['init', handleInit],
  ['client', handleClient],
  ['staff', handleStaff],
  ['engagement', handleEngagement],
  ['time', handleTime],
  ['expense', handleExpense],
  ['timer', handleTimer],
]);

/** Execute core setup & tracking commands; returns output payload or null if unhandled. */
export function runCoreCommand(cmd: string, args: ParsedCliArgs, baseDir: string): unknown {
  if (cmd === 'manifest') return TIME_BILLING_MANIFEST;
  const profile = runProfileCommand(cmd, args, baseDir);
  if (profile !== null) return profile;
  const handler = CORE_HANDLERS.get(cmd);
  if (handler === undefined) return null;
  return handler(args, resolveModuleDataDir(baseDir));
}

function handleInit(args: ParsedCliArgs, dataDir: string): unknown {
  const ledger = loadLedger(dataDir);
  const ledgerPath = saveLedger(dataDir, ledger);
  const profilePath = args.flags.get('entity-profile');
  const firm = profilePath !== undefined && profilePath.trim() !== ''
    ? importFirmEntityProfile(dataDir, profilePath)
    : null;
  return { initialized: true, dataDir, ledgerPath, firm };
}

function handleClient(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1];
  if (isClientFileSubcommand(sub)) return runClientFileCommand(args, dataDir);
  const ledger = loadLedger(dataDir);
  if (sub === 'list') return ledger.clients;
  if (sub === 'add') {
    const fields = clientFieldsFromProfile(args.flags);
    const rec = addClient(ledger, {
      id: requireFlag(args.flags, 'id'),
      name: fields.name !== '' ? fields.name : requireFlag(args.flags, 'name'),
      email: fields.email,
      taxId: fields.taxId,
    });
    saveLedger(dataDir, ledger);
    return { ...rec, taxId: rec.taxId === '' ? '' : maskEinTin(rec.taxId) };
  }
  fail('INVALID_INPUT', 'Usage: stb client <add|list|files|years|rollover|archive|verify-archive>');
}

function handleStaff(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1];
  const ledger = loadLedger(dataDir);
  if (sub === 'list') return ledger.staff;
  if (sub === 'add') {
    const rec = addStaff(ledger, {
      id: requireFlag(args.flags, 'id'),
      name: requireFlag(args.flags, 'name'),
      title: args.flags.get('title') ?? 'Senior Accountant',
      standardRateCents: parseMoneyToCents(requireFlag(args.flags, 'rate')),
      costRateCents: parseMoneyToCents(args.flags.get('cost-rate') ?? '0'),
    });
    saveLedger(dataDir, ledger);
    return rec;
  }
  fail('INVALID_INPUT', 'Usage: stb staff <add|list>');
}

function handleEngagement(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1];
  const ledger = loadLedger(dataDir);
  if (sub === 'list') return ledger.engagements;
  if (sub === 'add') {
    const rec = addEngagement(ledger, {
      id: requireFlag(args.flags, 'id'),
      clientId: requireFlag(args.flags, 'client'),
      name: requireFlag(args.flags, 'name'),
      type: (args.flags.get('type') ?? 'tax') as EngagementType,
      billingModel: (args.flags.get('model') ?? 'hourly') as BillingModel,
      fixedFeeCents: parseMoneyToCents(args.flags.get('fixed-fee') ?? '0'),
      taxYear: Number(args.flags.get('year') ?? String(new Date().getUTCFullYear())),
    });
    saveLedger(dataDir, ledger);
    return rec;
  }
  fail('INVALID_INPUT', 'Usage: stb engagement <add|list>');
}

function handleTime(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1];
  const ledger = loadLedger(dataDir);
  if (sub === 'list') return ledger.timeEntries;
  if (sub === 'add') {
    const rec = addTimeEntry(ledger, {
      staffId: requireFlag(args.flags, 'staff'),
      engagementId: requireFlag(args.flags, 'engagement'),
      date: args.flags.get('date') ?? new Date().toISOString().slice(0, 10),
      minutes: Number(requireFlag(args.flags, 'minutes')),
      billable: !args.bools.has('non-billable'),
      description: requireFlag(args.flags, 'desc'),
    });
    saveLedger(dataDir, ledger);
    return rec;
  }
  fail('INVALID_INPUT', 'Usage: stb time <add|list>');
}

function handleExpense(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1];
  const ledger = loadLedger(dataDir);
  if (sub === 'list') return ledger.expenses;
  if (sub === 'add') {
    const rec = addExpense(ledger, {
      staffId: requireFlag(args.flags, 'staff'),
      engagementId: requireFlag(args.flags, 'engagement'),
      date: args.flags.get('date') ?? new Date().toISOString().slice(0, 10),
      category: args.flags.get('category') ?? 'filing-fee',
      amountCents: parseMoneyToCents(requireFlag(args.flags, 'amount')),
      billable: !args.bools.has('non-billable'),
      description: requireFlag(args.flags, 'desc'),
    });
    saveLedger(dataDir, ledger);
    return rec;
  }
  fail('INVALID_INPUT', 'Usage: stb expense <add|list>');
}

function handleTimer(args: ParsedCliArgs, dataDir: string): unknown {
  const sub = args.positionals[1];
  const ledger = loadLedger(dataDir);
  if (sub === 'start') {
    const t = startTimer(ledger, {
      staffId: requireFlag(args.flags, 'staff'),
      engagementId: requireFlag(args.flags, 'engagement'),
      description: requireFlag(args.flags, 'desc'),
      billable: !args.bools.has('non-billable'),
    });
    saveLedger(dataDir, ledger);
    return t;
  }
  if (sub === 'stop') {
    const entry = stopTimer(ledger, requireFlag(args.flags, 'staff'));
    saveLedger(dataDir, ledger);
    return entry;
  }
  fail('INVALID_INPUT', 'Usage: stb timer <start|stop>');
}
