/**
 * Core domain types for sovereign-time-billing.
 * All money fields are integer cents (FM-023).
 */
import type { EntityProfile } from '../support/entity-profile.ts';
import type {
  AuditLogEvent,
  ClientRecord,
  CreditMemo,
  Engagement,
  ExpenseEntry,
  FixedFeeMilestone,
  Invoice,
  PaymentRecord,
  RateOverride,
  StaffMember,
  TrustTransaction,
  WipAdjustment,
} from './types-billing.ts';
import type {
  BillingCode,
  IdleGapPrompt,
  IntegrityFlag,
  InterruptedSession,
  PassiveSession,
  TimeAdjustmentRecord,
  TimeBillingSettings,
  TimeEntrySource,
  TimeReviewState,
  WorkLocation,
  WorkTargetNode,
} from './types-hybrid.ts';
import type { AccessElevationRequest, AccessSeat, EngagementAssignment } from './types-access.ts';
import type {
  EvergreenRetainer,
  ProgressBudget,
  RecurringFeeSchedule,
  ReplenishmentRequest,
  TrustBankStatement,
  TrustOutstandingCheck,
} from './types-practice.ts';
/** Data contract or operation for {. */
export type {
  AccessElevationRequest,
  AccessRole,
  AccessSeat,
  ElevationGrant,
  ElevationScope,
  ElevationStatus,
  EngagementAssignment,
} from './types-access.ts';

/** Data contract or operation for {. */
export type {
  EvergreenRetainer,
  EvergreenStatus,
  InvoicePurpose,
  ProgressBudget,
  RecurringCadence,
  RecurringFeeKind,
  RecurringFeeSchedule,
  RecurringFeeStatus,
  ReplenishmentRequest,
  ReplenishmentStatus,
  StaleTrustCheck,
  StaleTrustCheckSeverity,
  TrustBankStatement,
  TrustOutstandingCheck,
} from './types-practice.ts';

export type {
  ApprovalStatus,
  AuditLogEvent,
  BillingModel,
  ClientRecord,
  CreditMemo,
  Engagement,
  EngagementStatus,
  EngagementType,
  ExpenseEntry,
  FixedFeeMilestone,
  Invoice,
  InvoiceDiscount,
  InvoiceDiscountReason,
  InvoiceLine,
  InvoiceStatus,
  PaymentRecord,
  RateOverride,
  StaffMember,
  TrustTransaction,
  TrustTxType,
  WipAdjustment,
  WipAdjustmentReason,
} from './types-billing.ts';

/** Data contract or operation for {. */
export type {
  BillingCode,
  BillingCodeCategory,
  BusinessPresetDefinition,
  BusinessPresetId,
  IdleGapPrompt,
  IdleResolutionAction,
  IntegrityFlag,
  InterruptedSession,
  PassiveSession,
  EngagementBenchmark,
  RunawayResolutionAction,
  ScopeStatus,
  TimeAdjustmentAction,
  TimeAdjustmentRecord,
  TimeBillingSettings,
  TimeEntrySource,
  TimeReviewState,
  WorkLocation,
  WorkTargetKind,
  WorkTargetNode,
  WorkTargetStatus,
} from './types-hybrid.ts';

/** Data contract for ActiveTimer. */
export interface ActiveTimer {
  readonly staffId: string;
  readonly engagementId: string;
  readonly description: string;
  readonly billable: boolean;
  readonly startedAt: string;
  readonly lastHeartbeatAt: string;
  readonly timeZone: string;
  readonly billingCodeId: string | null;
  readonly workTargetId: string | null;
  readonly workLocation: WorkLocation | null;
  readonly crewTag: string | null;
  readonly equipmentTag: string | null;
  readonly idleOverrideSeconds: number;
}

/** Data contract for TimeEntry. */
export interface TimeEntry {
  readonly id: string;
  readonly engagementId: string;
  readonly clientId: string;
  readonly staffId: string;
  readonly date: string;
  readonly localDate: string;
  readonly timeZone: string;
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  readonly rawSeconds: number;
  readonly minutes: number;
  readonly billedMinutes: number;
  readonly source: TimeEntrySource;
  readonly reviewState: TimeReviewState;
  readonly needsReview: boolean;
  readonly reviewFlagReason: string | null;
  readonly integrityFlags: readonly IntegrityFlag[];
  readonly idleOverrideSeconds: number;
  readonly billingCodeId: string | null;
  readonly workTargetId: string | null;
  readonly workLocation: WorkLocation | null;
  readonly crewTag: string | null;
  readonly equipmentTag: string | null;
  readonly rateCentsPerHour: number;
  readonly costRateCentsPerHour: number;
  readonly amountCents: number;
  readonly costCents: number;
  readonly billable: boolean;
  readonly description: string;
  readonly wipHeld?: boolean;
  readonly invoiceId: string | null;
}

/** Data contract for TimeBillingLedger. */
export interface TimeBillingLedger {
  readonly schemaVersion: '1.0.0';
  readonly nextInvoiceSeq: number;
  readonly settings: TimeBillingSettings;
  readonly clients: ClientRecord[];
  readonly staff: StaffMember[];
  readonly rateOverrides: RateOverride[];
  readonly billingCodes: BillingCode[];
  readonly engagements: Engagement[];
  readonly workTargets: WorkTargetNode[];
  readonly milestones: FixedFeeMilestone[];
  readonly activeTimers: ActiveTimer[];
  readonly passiveSessions: PassiveSession[];
  readonly pendingIdlePrompts: IdleGapPrompt[];
  readonly interruptedSessions: InterruptedSession[];
  readonly timeEntries: TimeEntry[];
  readonly timeAdjustments: TimeAdjustmentRecord[];
  readonly expenses: ExpenseEntry[];
  readonly wipAdjustments: WipAdjustment[];
  readonly invoices: Invoice[];
  readonly payments: PaymentRecord[];
  readonly creditMemos: CreditMemo[];
  readonly trustTransactions: TrustTransaction[];
  readonly auditLog: AuditLogEvent[];
  readonly accessSeats: AccessSeat[];
  readonly engagementAssignments: EngagementAssignment[];
  readonly accessElevations: AccessElevationRequest[];
  readonly recurringFees: RecurringFeeSchedule[];
  readonly evergreenRetainers: EvergreenRetainer[];
  readonly replenishmentRequests: ReplenishmentRequest[];
  readonly progressBudgets: ProgressBudget[];
  readonly trustBankStatements: TrustBankStatement[];
  readonly trustOutstandingChecks: TrustOutstandingCheck[];
  firmProfile: EntityProfile | null;
}
