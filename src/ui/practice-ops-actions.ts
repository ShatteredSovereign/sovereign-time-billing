/**
 * Practice UI actions for firm details, timers, idle prompts, workbench, write-downs, and seats.
 */
import { fail } from '../core/index.ts';
import {
  applyOwnerWipBillingAction,
  decideWipAdjustment,
  loadLedger,
  proposeWipAdjustment,
  recordActivityHeartbeat,
  registerAccessSeat,
  resolveIdleGap,
  saveLedger,
  setEngagementBenchmark,
  startTimer,
  stopTimer,
  type IdleResolutionAction,
  type ScopeStatus,
  type TimeBillingLedger,
  type WipAdjustmentReason,
} from '../domain/index.ts';
import { ENTITY_PROFILE_SCHEMA, parseEntityProfile } from '../support/entity-profile.ts';
import { createStandaloneContext } from '../module-contract/index.ts';
import { parseDollarCents, parseHoursToMinutes, requireSafeText, slugId, uniqueId } from './practice-parse.ts';

const SCOPE: ReadonlySet<string> = new Set(['same_scope', 'scope_expanded', 'scope_reduced', 'new_engagement']);
const WIP_REASONS: ReadonlySet<string> = new Set(['scope-creep', 'efficiency', 'client-goodwill', 'fixed-fee-cap', 'billing-error', 'partner-discretion']);
const IDLE_ACTIONS: ReadonlySet<string> = new Set(['keep', 'reassign', 'move_to_overhead', 'trim_discard']);
const ROLES: ReadonlySet<string> = new Set(['owner', 'partner', 'payroll_admin', 'manager', 'senior', 'reviewer', 'preparer', 'staff', 'bookkeeper', 'read-only']);

function text(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? requireSafeText(value, key) : '';
}

function required(body: Record<string, unknown>, key: string, label: string): string {
  const value = text(body, key).trim();
  if (value.length === 0) fail('INVALID_INPUT', `${label} is required`);
  return value;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function dateOrToday(body: Record<string, unknown>): string {
  const value = text(body, 'date').trim();
  return value.length > 0 ? value : todayIso();
}

function firmEin(ledger: TimeBillingLedger, body: Record<string, unknown>): string {
  const submitted = text(body, 'ein').trim();
  if (submitted.length === 0 || submitted.includes('*')) return ledger.firmProfile?.ein ?? '';
  return submitted;
}

function keptProfileField(ledger: TimeBillingLedger, key: 'entityType' | 'fiscalYearEnd' | 'accountingMethod'): string {
  return ledger.firmProfile === null ? '' : ledger.firmProfile[key];
}

function saveFirmAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const legalName = required(body, 'legalName', 'Firm legal name');
  const profile = parseEntityProfile({
    schemaVersion: ENTITY_PROFILE_SCHEMA,
    legalName,
    dbaName: text(body, 'dbaName').trim(),
    ein: firmEin(ledger, body),
    entityType: keptProfileField(ledger, 'entityType'),
    fiscalYearEnd: keptProfileField(ledger, 'fiscalYearEnd'),
    accountingMethod: keptProfileField(ledger, 'accountingMethod'),
    address: {
      line1: text(body, 'line1').trim(),
      line2: text(body, 'line2').trim(),
      city: text(body, 'city').trim(),
      state: text(body, 'state').trim(),
      postalCode: text(body, 'postalCode').trim(),
      country: text(body, 'country').trim(),
    },
    phone: text(body, 'phone').trim(),
    email: text(body, 'email').trim(),
    state: text(body, 'state').trim(),
    stateRegistrations: ledger.firmProfile === null ? [] : ledger.firmProfile.stateRegistrations,
  });
  ledger.firmProfile = profile;
  return { legalName: profile.legalName };
}

function startTimerAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const codeId = text(body, 'billingCodeId').trim();
  return startTimer(ledger, {
    staffId: required(body, 'staffId', 'Staff'),
    engagementId: required(body, 'engagementId', 'Engagement'),
    description: required(body, 'description', 'Description'),
    billingCodeId: codeId.length > 0 ? codeId : null,
  });
}

function stopTimerAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  return stopTimer(ledger, required(body, 'staffId', 'Staff'));
}

function heartbeatAction(ledger: TimeBillingLedger, body: Record<string, unknown>, dataDir: string): unknown {
  return recordActivityHeartbeat(ledger, { staffId: required(body, 'staffId', 'Staff'), dataDir });
}

function idleResolveAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const action = required(body, 'idleAction', 'Idle choice');
  if (!IDLE_ACTIONS.has(action)) fail('INVALID_INPUT', 'Choose how to handle the idle time');
  const target = text(body, 'engagementId').trim();
  return resolveIdleGap(ledger, {
    promptId: required(body, 'promptId', 'Idle prompt'),
    action: action as IdleResolutionAction,
    targetEngagementId: target.length > 0 ? target : null,
    reason: text(body, 'reason').trim() || 'Idle time reviewed',
  });
}

function benchmarkAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const scope = text(body, 'scopeStatus').trim() || 'new_engagement';
  if (!SCOPE.has(scope)) fail('INVALID_INPUT', 'Choose a scope tag');
  const pctRaw = text(body, 'annualPct').trim() || '0';
  const pct = Number(pctRaw);
  if (!Number.isFinite(pct)) fail('INVALID_INPUT', 'Annual percent must be a number such as 5');
  return setEngagementBenchmark(ledger, {
    engagementId: required(body, 'engagementId', 'Engagement'),
    priorYearMinutes: parseHoursToMinutes(required(body, 'priorHours', 'Prior-year hours')),
    priorYearBilledCents: parseDollarCents(required(body, 'priorBilled', 'Prior-year billed'), 'Prior-year billed'),
    annualAdjustmentPct: pct,
    scopeStatus: scope as ScopeStatus,
    scopeChangeNote: text(body, 'note').trim(),
  });
}

function writeDownAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const reason = text(body, 'reason').trim() || 'partner-discretion';
  if (!WIP_REASONS.has(reason)) fail('INVALID_INPUT', 'Choose a write-down reason');
  const amount = parseDollarCents(required(body, 'amount', 'Write-down amount'), 'Write-down amount');
  if (amount <= 0) fail('INVALID_INPUT', 'Write-down amount must be greater than zero');
  const ctx = createStandaloneContext();
  const proposed = proposeWipAdjustment(ledger, {
    engagementId: required(body, 'engagementId', 'Engagement'),
    date: dateOrToday(body),
    deltaCents: -amount,
    reason: reason as WipAdjustmentReason,
    memo: required(body, 'memo', 'Write-down memo'),
  }, ctx);
  return decideWipAdjustment(ledger, proposed.id, 'approved', ctx);
}

function workbenchBillAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const reason = text(body, 'reason').trim() || 'partner-discretion';
  if (!WIP_REASONS.has(reason)) fail('INVALID_INPUT', 'Choose a billing reason');
  return applyOwnerWipBillingAction(ledger, {
    engagementId: required(body, 'engagementId', 'Engagement'),
    date: dateOrToday(body),
    mode: 'target_amount',
    targetBilledCents: parseDollarCents(required(body, 'amount', 'Target bill'), 'Target bill'),
    reason: reason as WipAdjustmentReason,
    memo: required(body, 'memo', 'Billing memo'),
  }, createStandaloneContext());
}

function seatAction(ledger: TimeBillingLedger, body: Record<string, unknown>): unknown {
  const role = required(body, 'role', 'Role');
  if (!ROLES.has(role)) fail('INVALID_INPUT', 'Choose a seat role');
  const staffId = required(body, 'staffId', 'Staff');
  const staff = ledger.staff.find((s) => s.id === staffId);
  const seatId = uniqueId(slugId(staff?.name ?? staffId, 'seat'), new Set(ledger.accessSeats.map((s) => s.seatId)));
  const actor = ledger.accessSeats.find((s) => s.active && (s.role === 'owner' || s.role === 'partner' || s.role === 'payroll_admin'));
  return registerAccessSeat(ledger, {
    seatId,
    staffId,
    role,
    ...(actor !== undefined ? { actorSeatId: actor.seatId } : {}),
  });
}

const OPS: ReadonlyMap<string, (ledger: TimeBillingLedger, body: Record<string, unknown>, dataDir: string) => unknown> = new Map([
  ['firm', (l, b) => saveFirmAction(l, b)],
  ['timer-start', (l, b) => startTimerAction(l, b)],
  ['timer-stop', (l, b) => stopTimerAction(l, b)],
  ['heartbeat', (l, b, dir) => heartbeatAction(l, b, dir)],
  ['idle-resolve', (l, b) => idleResolveAction(l, b)],
  ['benchmark', (l, b) => benchmarkAction(l, b)],
  ['write-down', (l, b) => writeDownAction(l, b)],
  ['workbench-bill', (l, b) => workbenchBillAction(l, b)],
  ['seat', (l, b) => seatAction(l, b)],
]);

/** Apply an extended practice action when the core map does not handle it. */
export function applyOpsAction(dataDir: string, action: string, body: import('./practice-http.ts').PracticeBody): unknown {
  const handler = OPS.get(action);
  if (handler === undefined) return null;
  const ledger = loadLedger(dataDir);
  const result = handler(ledger, body, dataDir);
  saveLedger(dataDir, ledger);
  return result;
}
