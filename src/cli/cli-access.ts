/**
 * CLI commands for seat registry, actor-scoped views, elevation requests, and anomaly review.
 */
import { TimeBillingError } from '../core/index.ts';
import {
  approveAccessElevation,
  assignEngagementReviewer,
  denyAccessElevation,
  detectAccessAnomalies,
  endAccessSession,
  listElevationRequests,
  loadLedger,
  queryScopedRealization,
  queryScopedStaff,
  queryScopedStaffMetrics,
  queryScopedTimeEntries,
  queryScopedWip,
  registerAccessSeat,
  requestAccessElevation,
  resolveActor,
  requirePrivileged,
  saveLedger,
  type ScopedQuery,
  type TimeBillingLedger,
} from '../domain/index.ts';
import { resolveModuleDataDir } from '../module-contract/index.ts';
import { requireFlag, type ParsedCliArgs } from './args.ts';

type AccessHandler = (args: ParsedCliArgs, ledger: TimeBillingLedger) => unknown;

function ref(args: ParsedCliArgs): { seatId: string; workstation?: string } {
  const out: { seatId: string; workstation?: string } = { seatId: args.flags.get('seat') ?? '' };
  const ws = args.flags.get('workstation');
  if (ws !== undefined) out.workstation = ws;
  return out;
}

function scoped(args: ParsedCliArgs): ScopedQuery {
  return {
    ...ref(args),
    staffId: args.flags.get('staff') ?? null,
    engagementId: args.flags.get('engagement') ?? null,
    export: args.bools.has('export'),
  };
}

const ACCESS_SUBCOMMANDS: ReadonlyMap<string, AccessHandler> = new Map<string, AccessHandler>([
  ['seat-add', (a, l) => registerAccessSeat(l, {
    seatId: requireFlag(a.flags, 'id'), staffId: requireFlag(a.flags, 'staff'), role: requireFlag(a.flags, 'role'),
    actorSeatId: a.flags.get('seat'), workstation: a.flags.get('workstation'),
  })],
  ['assign', (a, l) => {
    assignEngagementReviewer(l, {
      actorSeatId: requireFlag(a.flags, 'seat'), engagementId: requireFlag(a.flags, 'engagement'),
      staffId: requireFlag(a.flags, 'staff'), workstation: a.flags.get('workstation'),
    });
    return { assigned: true };
  }],
  ['time', (a, l) => queryScopedTimeEntries(l, scoped(a))],
  ['staff', (a, l) => queryScopedStaff(l, scoped(a))],
  ['metrics', (a, l) => queryScopedStaffMetrics(l, scoped(a))],
  ['wip', (a, l) => queryScopedWip(l, scoped(a))],
  ['realization', (a, l) => queryScopedRealization(l, scoped(a))],
  ['request', (a, l) => requestAccessElevation(l, {
    ...ref(a), id: requireFlag(a.flags, 'id'), scope: requireFlag(a.flags, 'scope'), reason: requireFlag(a.flags, 'reason'),
    targetStaffId: a.flags.get('target-staff') ?? null, engagementId: a.flags.get('engagement') ?? null,
  })],
  ['approve', (a, l) => approveAccessElevation(l, { ...ref(a), requestId: requireFlag(a.flags, 'id'), grant: requireFlag(a.flags, 'grant') })],
  ['deny', (a, l) => denyAccessElevation(l, { ...ref(a), requestId: requireFlag(a.flags, 'id') })],
  ['requests', (a, l) => listElevationRequests(l, ref(a))],
  ['session-end', (a, l) => ({ ended: endAccessSession(l, ref(a)) })],
  ['anomalies', (a, l) => {
    const actor = resolveActor(l, ref(a), 'access:anomalies');
    requirePrivileged(l, actor, 'access:anomalies');
    return detectAccessAnomalies(l);
  }],
  ['seats', (a, l) => {
    const actor = resolveActor(l, ref(a), 'access:seats');
    requirePrivileged(l, actor, 'access:seats');
    return l.accessSeats;
  }],
]);

/** Run `stb access <subcommand>`; persists audit events even when access is denied. */
export function runAccessCommand(cmd: string, args: ParsedCliArgs, baseDir: string): unknown {
  if (cmd !== 'access') return null;
  const handler = ACCESS_SUBCOMMANDS.get(args.positionals[1] ?? '');
  if (handler === undefined) {
    throw new TimeBillingError('INVALID_INPUT', `Usage: stb access <${[...ACCESS_SUBCOMMANDS.keys()].join('|')}>`);
  }
  const dataDir = resolveModuleDataDir(baseDir);
  const ledger = loadLedger(dataDir);
  try {
    const result = handler(args, ledger);
    saveLedger(dataDir, ledger);
    return result;
  } catch (err) {
    saveLedger(dataDir, ledger);
    throw err;
  }
}

/** True when scoped enforcement applies: seats registered, or the caller supplied --seat. */
export function scopedEnforcementActive(ledger: TimeBillingLedger, args: ParsedCliArgs): boolean {
  return ledger.accessSeats.length > 0 || args.flags.has('seat');
}


const LEGACY: ReadonlyMap<string, (ledger: TimeBillingLedger, args: ParsedCliArgs) => unknown> = new Map<string, (ledger: TimeBillingLedger, args: ParsedCliArgs) => unknown>([
  ['time:list', (l, a) => queryScopedTimeEntries(l, scoped(a))],
  ['staff:list', (l, a) => queryScopedStaff(l, scoped(a))],
  ['wip:staff', (l, a) => queryScopedStaffMetrics(l, scoped(a))],
]);

function legacyKey(cmd: string, args: ParsedCliArgs): string {
  const sub = args.positionals[1] ?? (cmd === 'wip' ? 'summary' : '');
  return `${cmd}:${sub}`;
}

/**
 * Apply staff isolation to legacy list commands (time list, staff list, wip staff) once seats exist.
 * Before any seat is registered the standalone operator is the owner and legacy output is unchanged.
 */
export function enforceLegacyCliScope(cmd: string, args: ParsedCliArgs, baseDir: string): unknown {
  const fn = LEGACY.get(legacyKey(cmd, args));
  if (fn === undefined) return null;
  const dataDir = resolveModuleDataDir(baseDir);
  const ledger = loadLedger(dataDir);
  if (!scopedEnforcementActive(ledger, args)) return null;
  try {
    const out = fn(ledger, args);
    saveLedger(dataDir, ledger);
    return out;
  } catch (err) {
    saveLedger(dataDir, ledger);
    throw err;
  }
}
