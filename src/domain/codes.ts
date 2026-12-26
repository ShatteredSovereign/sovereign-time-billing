/**
 * Owner-configurable billing codes (soft-archive lifecycle), neutral cross-industry work targets
 * (phases / cost codes / change orders), and internal overhead fallback bucket.
 */
import {
  assertInSet,
  assertNonEmptyText,
  assertPositiveCents,
  assertSafeId,
  fail,
} from '../core/index.ts';
import { appendAuditEvent } from './store.ts';
import type {
  BillingCode,
  BillingCodeCategory,
  TimeBillingLedger,
  WorkLocation,
  WorkTargetKind,
  WorkTargetNode,
} from './types.ts';

export const OVERHEAD_CLIENT_ID = 'firm-overhead';
export const OVERHEAD_ENGAGEMENT_ID = 'firm-overhead-internal';
export const OVERHEAD_CODE_ID = 'code-overhead';

const MAX_CODE_LEN = 40;
const MAX_NAME_LEN = 160;
const DEFAULT_TAX_YEAR = 2026;

const CODE_CATEGORIES: ReadonlySet<BillingCodeCategory> = new Set([
  'billable', 'non_billable', 'admin', 'pto', 'cpe',
]);
const WORK_LOCATIONS: ReadonlySet<WorkLocation> = new Set(['office', 'field', 'shop', 'travel']);
const WORK_TARGET_KINDS: ReadonlySet<WorkTargetKind> = new Set(['phase', 'cost_code', 'change_order']);

/** Data contract for AddBillingCodeInput. */
export interface AddBillingCodeInput {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly category: BillingCodeCategory;
  readonly billable?: boolean;
  readonly defaultRateCentsPerHour?: number | null;
  readonly requireMemo?: boolean;
  readonly defaultWorkLocation?: WorkLocation | null;
  readonly seatId?: string | null;
}

function optionalRate(rate: number | null | undefined): number | null {
  return rate !== undefined && rate !== null ? assertPositiveCents(rate, 'defaultRateCentsPerHour') : null;
}

function optionalWorkLocation(loc: WorkLocation | null | undefined): WorkLocation | null {
  return loc !== undefined && loc !== null ? assertInSet(loc, WORK_LOCATIONS, 'defaultWorkLocation') : null;
}

/** Add an owner-managed time & billing code. */
export function addBillingCode(ledger: TimeBillingLedger, input: AddBillingCodeInput): BillingCode {
  const id = assertSafeId(input.id, 'billing code id');
  if (ledger.billingCodes.some((c) => c.id === id)) {
    fail('STATE_CONFLICT', `Billing code already exists: ${id}`);
  }
  const category = assertInSet(input.category, CODE_CATEGORIES, 'billing code category');
  const billable = input.billable ?? (category === 'billable');
  const record: BillingCode = {
    id,
    code: assertNonEmptyText(input.code, 'billing code', MAX_CODE_LEN).toUpperCase(),
    name: assertNonEmptyText(input.name, 'billing code name', MAX_NAME_LEN),
    category,
    billable,
    defaultRateCentsPerHour: optionalRate(input.defaultRateCentsPerHour),
    requireMemo: input.requireMemo ?? false,
    active: true,
    archivedAt: null,
    defaultWorkLocation: optionalWorkLocation(input.defaultWorkLocation),
  };
  ledger.billingCodes.push(record);
  appendAuditEvent(ledger, 'code:add', input.seatId ?? null, id);
  return record;
}

/** Soft-archive a billing code so historical entries remain valid while new entries are blocked. */
export function archiveBillingCode(
  ledger: TimeBillingLedger,
  codeId: string,
  archivedAtIso?: string,
  seatId?: string | null,
): BillingCode {
  const idx = ledger.billingCodes.findIndex((c) => c.id === codeId);
  const existing = idx >= 0 ? ledger.billingCodes[idx] : undefined;
  if (existing === undefined) fail('NOT_FOUND', `Billing code not found: ${codeId}`);
  const updated: BillingCode = {
    ...existing,
    active: false,
    archivedAt: archivedAtIso ?? new Date().toISOString(),
  };
  ledger.billingCodes[idx] = updated;
  appendAuditEvent(ledger, 'code:archive', seatId ?? null, codeId);
  return updated;
}

/** Reactivate a previously archived billing code. */
export function reactivateBillingCode(
  ledger: TimeBillingLedger,
  codeId: string,
  seatId?: string | null,
): BillingCode {
  const idx = ledger.billingCodes.findIndex((c) => c.id === codeId);
  const existing = idx >= 0 ? ledger.billingCodes[idx] : undefined;
  if (existing === undefined) fail('NOT_FOUND', `Billing code not found: ${codeId}`);
  const updated: BillingCode = { ...existing, active: true, archivedAt: null };
  ledger.billingCodes[idx] = updated;
  appendAuditEvent(ledger, 'code:reactivate', seatId ?? null, codeId);
  return updated;
}

/** Ensure the non-billable internal overhead fallback client, engagement, and code exist. */
function ensureOverheadClientAndEngagement(ledger: TimeBillingLedger): void {
  const now = new Date().toISOString();
  if (!ledger.clients.some((c) => c.id === OVERHEAD_CLIENT_ID)) {
    ledger.clients.push({ id: OVERHEAD_CLIENT_ID, name: 'Internal Company Overhead', email: '', taxId: '', active: true, createdAt: now });
  }
  if (!ledger.engagements.some((e) => e.id === OVERHEAD_ENGAGEMENT_ID)) {
    ledger.engagements.push({ id: OVERHEAD_ENGAGEMENT_ID, clientId: OVERHEAD_CLIENT_ID, name: 'Internal Overhead (Uncoded)', type: 'bookkeeping', billingModel: 'hourly', fixedFeeCents: 0, status: 'active', taxYear: DEFAULT_TAX_YEAR, createdAt: now });
  }
}

/** Ensure the non-billable internal overhead fallback client, engagement, and code exist. */
export function ensureInternalOverhead(ledger: TimeBillingLedger): {
  readonly clientId: string;
  readonly engagementId: string;
  readonly billingCodeId: string;
} {
  ensureOverheadClientAndEngagement(ledger);
  if (!ledger.billingCodes.some((c) => c.id === OVERHEAD_CODE_ID)) {
    const isFirm = ledger.settings.preset === 'cpa_firm' || ledger.settings.preset === 'bookkeeping_practice';
    ledger.billingCodes.push({
      id: OVERHEAD_CODE_ID, code: isFirm ? 'FIRM_OVERHEAD' : 'COMPANY_OVERHEAD',
      name: 'Internal Overhead (Uncoded)', category: 'admin', billable: false,
      defaultRateCentsPerHour: null, requireMemo: false, active: true, archivedAt: null, defaultWorkLocation: 'office',
    });
  }
  return { clientId: OVERHEAD_CLIENT_ID, engagementId: OVERHEAD_ENGAGEMENT_ID, billingCodeId: OVERHEAD_CODE_ID };
}

/** Data contract for AddWorkTargetInput. */
export interface AddWorkTargetInput {
  readonly id: string;
  readonly engagementId: string;
  readonly parentId?: string | null;
  readonly kind: WorkTargetKind;
  readonly code: string;
  readonly name: string;
  readonly billable?: boolean;
  readonly approved?: boolean;
  readonly seatId?: string | null;
}

/** Add a phase, cost code, or change order under an engagement/job. */
export function addWorkTarget(ledger: TimeBillingLedger, input: AddWorkTargetInput): WorkTargetNode {
  const id = assertSafeId(input.id, 'work target id');
  if (ledger.workTargets.some((w) => w.id === id)) {
    fail('STATE_CONFLICT', `Work target already exists: ${id}`);
  }
  if (!ledger.engagements.some((e) => e.id === input.engagementId)) {
    fail('NOT_FOUND', `Engagement not found: ${input.engagementId}`);
  }
  const kind = assertInSet(input.kind, WORK_TARGET_KINDS, 'work target kind');
  const status = kind === 'change_order' && input.approved !== true ? 'pending_authorization' : 'active';
  const node: WorkTargetNode = {
    id,
    engagementId: input.engagementId,
    parentId: input.parentId ?? null,
    kind,
    code: assertNonEmptyText(input.code, 'work target code', MAX_CODE_LEN).toUpperCase(),
    name: assertNonEmptyText(input.name, 'work target name', MAX_NAME_LEN),
    status,
    billable: input.billable ?? true,
  };
  ledger.workTargets.push(node);
  appendAuditEvent(ledger, 'target:add', input.seatId ?? null, id);
  return node;
}

/** Approve a pending-authorization change order work target. */
export function approveWorkTarget(
  ledger: TimeBillingLedger,
  targetId: string,
  seatId?: string | null,
): WorkTargetNode {
  const idx = ledger.workTargets.findIndex((w) => w.id === targetId);
  const existing = idx >= 0 ? ledger.workTargets[idx] : undefined;
  if (existing === undefined) fail('NOT_FOUND', `Work target not found: ${targetId}`);
  const updated: WorkTargetNode = { ...existing, status: 'approved' };
  ledger.workTargets[idx] = updated;
  appendAuditEvent(ledger, 'target:approve', seatId ?? null, targetId);
  return updated;
}
