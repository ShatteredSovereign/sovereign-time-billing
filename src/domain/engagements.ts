/**
 * Client, Staff, Rate Override, Engagement, and Fixed-Fee Milestone management.
 */
import {
  assertInSet,
  assertIsoDate,
  assertNonEmptyText,
  assertNonNegativeCents,
  assertPositiveCents,
  assertPositiveInt,
  assertSafeId,
  fail,
} from '../core/index.ts';
import { appendAuditEvent } from './store.ts';
import type {
  BillingModel,
  ClientRecord,
  Engagement,
  EngagementType,
  FixedFeeMilestone,
  RateOverride,
  StaffMember,
  TimeBillingLedger,
} from './types.ts';

const ENGAGEMENT_TYPES: ReadonlySet<EngagementType> = new Set([
  'tax',
  'audit',
  'advisory',
  'bookkeeping',
]);

const MAX_NAME_LEN = 200;
const MAX_TITLE_LEN = 120;
const DEFAULT_TARGET_MINUTES = 8400;
const MAX_MONTHLY_MINUTES = 44_640;
const MAX_TAX_YEAR = 2100;

const BILLING_MODELS: ReadonlySet<BillingModel> = new Set([
  'hourly',
  'fixed-fee',
  'progress',
]);

/** Data contract for AddClientInput. */
export interface AddClientInput {
  readonly id: string;
  readonly name: string;
  readonly email?: string;
  readonly taxId?: string;
  readonly seatId?: string | null;
}

/** Add a new client record to the ledger. */
export function addClient(ledger: TimeBillingLedger, input: AddClientInput): ClientRecord {
  const id = assertSafeId(input.id, 'client id');
  if (ledger.clients.some((c) => c.id === id)) {
    fail('STATE_CONFLICT', `Client already exists: ${id}`);
  }
  const record: ClientRecord = {
    id,
    name: assertNonEmptyText(input.name, 'client name', MAX_NAME_LEN),
    email: (input.email ?? '').trim(),
    taxId: (input.taxId ?? '').trim(),
    active: true,
    createdAt: new Date().toISOString(),
  };
  ledger.clients.push(record);
  appendAuditEvent(ledger, 'client:add', input.seatId ?? null, id);
  return record;
}

/** Data contract for AddStaffInput. */
export interface AddStaffInput {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly standardRateCents: number;
  readonly costRateCents: number;
  readonly targetBillableMinutesPerMonth?: number;
  readonly seatId?: string | null;
}

/** Add a staff member with standard billing and internal cost rates. */
export function addStaff(ledger: TimeBillingLedger, input: AddStaffInput): StaffMember {
  const id = assertSafeId(input.id, 'staff id');
  if (ledger.staff.some((s) => s.id === id)) {
    fail('STATE_CONFLICT', `Staff member already exists: ${id}`);
  }
  const targetMins = input.targetBillableMinutesPerMonth ?? DEFAULT_TARGET_MINUTES;
  const member: StaffMember = {
    id,
    name: assertNonEmptyText(input.name, 'staff name', MAX_NAME_LEN),
    title: assertNonEmptyText(input.title, 'staff title', MAX_TITLE_LEN),
    standardRateCents: assertNonNegativeCents(input.standardRateCents, 'standardRateCents'),
    costRateCents: assertNonNegativeCents(input.costRateCents, 'costRateCents'),
    targetBillableMinutesPerMonth: assertPositiveInt(targetMins, 'targetBillableMinutesPerMonth', MAX_MONTHLY_MINUTES),
    active: true,
  };
  ledger.staff.push(member);
  appendAuditEvent(ledger, 'staff:add', input.seatId ?? null, id);
  return member;
}

/** Data contract for SetRateOverrideInput. */
export interface SetRateOverrideInput {
  readonly id: string;
  readonly staffId: string;
  readonly clientId?: string | null;
  readonly engagementId?: string | null;
  readonly billingCodeId?: string | null;
  readonly rateCentsPerHour: number;
  readonly effectiveDate: string;
  readonly seatId?: string | null;
}

/** Add a client-level, code-level, or engagement-level effective-dated staff rate override. */
export function setRateOverride(ledger: TimeBillingLedger, input: SetRateOverrideInput): RateOverride {
  const id = assertSafeId(input.id, 'rate override id');
  if (!ledger.staff.some((s) => s.id === input.staffId)) {
    fail('NOT_FOUND', `Staff member not found: ${input.staffId}`);
  }
  const clientId = input.clientId ?? null;
  const engagementId = input.engagementId ?? null;
  const billingCodeId = input.billingCodeId ?? null;
  if (clientId === null && engagementId === null) {
    fail('INVALID_INPUT', 'Rate override must specify clientId or engagementId');
  }
  const override: RateOverride = {
    id,
    staffId: input.staffId,
    clientId,
    engagementId,
    billingCodeId,
    rateCentsPerHour: assertPositiveCents(input.rateCentsPerHour, 'rateCentsPerHour'),
    effectiveDate: assertIsoDate(input.effectiveDate, 'effectiveDate'),
  };
  ledger.rateOverrides.push(override);
  appendAuditEvent(ledger, 'rate-override:add', input.seatId ?? null, id);
  return override;
}

/** Data contract for AddEngagementInput. */
export interface AddEngagementInput {
  readonly id: string;
  readonly clientId: string;
  readonly name: string;
  readonly type: EngagementType;
  readonly billingModel: BillingModel;
  readonly fixedFeeCents?: number;
  readonly taxYear: number;
  readonly seatId?: string | null;
}

/** Create a client engagement (Tax, Audit, Advisory, or Bookkeeping). */
export function addEngagement(ledger: TimeBillingLedger, input: AddEngagementInput): Engagement {
  const id = assertSafeId(input.id, 'engagement id');
  if (ledger.engagements.some((e) => e.id === id)) {
    fail('STATE_CONFLICT', `Engagement already exists: ${id}`);
  }
  if (!ledger.clients.some((c) => c.id === input.clientId)) {
    fail('NOT_FOUND', `Client not found: ${input.clientId}`);
  }
  const engagement: Engagement = {
    id,
    clientId: input.clientId,
    name: assertNonEmptyText(input.name, 'engagement name', MAX_NAME_LEN),
    type: assertInSet(input.type, ENGAGEMENT_TYPES, 'engagement type'),
    billingModel: assertInSet(input.billingModel, BILLING_MODELS, 'billing model'),
    fixedFeeCents: assertNonNegativeCents(input.fixedFeeCents ?? 0, 'fixedFeeCents'),
    status: 'active',
    taxYear: assertPositiveInt(input.taxYear, 'taxYear', MAX_TAX_YEAR),
    createdAt: new Date().toISOString(),
  };
  ledger.engagements.push(engagement);
  appendAuditEvent(ledger, 'engagement:add', input.seatId ?? null, id);
  return engagement;
}

/** Data contract for AddMilestoneInput. */
export interface AddMilestoneInput {
  readonly id: string;
  readonly engagementId: string;
  readonly title: string;
  readonly amountCents: number;
  readonly dueDate: string;
  readonly seatId?: string | null;
}

/** Schedule a fixed-fee or progress-billing milestone on an engagement. */
export function addMilestone(ledger: TimeBillingLedger, input: AddMilestoneInput): FixedFeeMilestone {
  const id = assertSafeId(input.id, 'milestone id');
  if (!ledger.engagements.some((e) => e.id === input.engagementId)) {
    fail('NOT_FOUND', `Engagement not found: ${input.engagementId}`);
  }
  const milestone: FixedFeeMilestone = {
    id,
    engagementId: input.engagementId,
    title: assertNonEmptyText(input.title, 'milestone title', MAX_NAME_LEN),
    amountCents: assertPositiveCents(input.amountCents, 'milestone amountCents'),
    dueDate: assertIsoDate(input.dueDate, 'dueDate'),
    billedInvoiceId: null,
  };
  ledger.milestones.push(milestone);
  appendAuditEvent(ledger, 'milestone:add', input.seatId ?? null, id);
  return milestone;
}
