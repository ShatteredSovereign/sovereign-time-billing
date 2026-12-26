/**
 * Core domain types for sovereign-time-billing.
 * All money fields are integer cents (FM-023).
 */

export type EngagementType = 'tax' | 'audit' | 'advisory' | 'bookkeeping';
export type BillingModel = 'hourly' | 'fixed-fee' | 'progress';
export type EngagementStatus = 'active' | 'on-hold' | 'completed' | 'archived';

export type WipAdjustmentReason =
  | 'scope-creep'
  | 'efficiency'
  | 'client-goodwill'
  | 'fixed-fee-cap'
  | 'billing-error'
  | 'partner-discretion';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export type InvoiceStatus = 'draft' | 'approved' | 'paid' | 'void';
export type TrustTxType = 'deposit' | 'disbursement' | 'refund' | 'transfer-to-operating';

/** Data contract for ClientRecord. */
export interface ClientRecord {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly taxId: string;
  readonly active: boolean;
  readonly createdAt: string;
}

/** Data contract for StaffMember. */
export interface StaffMember {
  readonly id: string;
  readonly name: string;
  readonly title: string;
  readonly standardRateCents: number;
  readonly costRateCents: number;
  readonly targetBillableMinutesPerMonth: number;
  readonly active: boolean;
}

/** Data contract for RateOverride. */
export interface RateOverride {
  readonly id: string;
  readonly staffId: string;
  readonly clientId: string | null;
  readonly engagementId: string | null;
  readonly rateCentsPerHour: number;
  readonly effectiveDate: string;
}

/** Data contract for FixedFeeMilestone. */
export interface FixedFeeMilestone {
  readonly id: string;
  readonly engagementId: string;
  readonly title: string;
  readonly amountCents: number;
  readonly dueDate: string;
  readonly billedInvoiceId: string | null;
}

/** Data contract for Engagement. */
export interface Engagement {
  readonly id: string;
  readonly clientId: string;
  readonly name: string;
  readonly type: EngagementType;
  readonly billingModel: BillingModel;
  readonly fixedFeeCents: number;
  readonly status: EngagementStatus;
  readonly taxYear: number;
  readonly createdAt: string;
}

/** Data contract for ActiveTimer. */
export interface ActiveTimer {
  readonly staffId: string;
  readonly engagementId: string;
  readonly description: string;
  readonly billable: boolean;
  readonly startedAt: string;
}

/** Data contract for TimeEntry. */
export interface TimeEntry {
  readonly id: string;
  readonly engagementId: string;
  readonly clientId: string;
  readonly staffId: string;
  readonly date: string;
  readonly minutes: number;
  readonly rateCentsPerHour: number;
  readonly costRateCentsPerHour: number;
  readonly amountCents: number;
  readonly costCents: number;
  readonly billable: boolean;
  readonly description: string;
  readonly invoiceId: string | null;
}

/** Data contract for ExpenseEntry. */
export interface ExpenseEntry {
  readonly id: string;
  readonly engagementId: string;
  readonly clientId: string;
  readonly staffId: string;
  readonly date: string;
  readonly category: string;
  readonly amountCents: number;
  readonly billable: boolean;
  readonly description: string;
  readonly invoiceId: string | null;
}

/** Data contract for WipAdjustment. */
export interface WipAdjustment {
  readonly id: string;
  readonly engagementId: string;
  readonly clientId: string;
  readonly date: string;
  /** Positive = write-up; negative = write-down. */
  readonly deltaCents: number;
  readonly reason: WipAdjustmentReason;
  readonly memo: string;
  readonly status: ApprovalStatus;
  readonly createdBySeatId: string | null;
  readonly approvedBySeatId: string | null;
  readonly invoiceId: string | null;
}

/** Data contract for InvoiceLine. */
export interface InvoiceLine {
  readonly kind: 'time' | 'expense' | 'milestone' | 'wip-adjustment';
  readonly sourceId: string;
  readonly description: string;
  readonly amountCents: number;
}

/** Data contract for Invoice. */
export interface Invoice {
  readonly id: string;
  readonly invoiceNumber: string;
  readonly clientId: string;
  readonly engagementId: string;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly status: InvoiceStatus;
  readonly lines: readonly InvoiceLine[];
  readonly subtotalCents: number;
  readonly creditCents: number;
  readonly paidCents: number;
  readonly balanceCents: number;
  readonly createdBySeatId: string | null;
  readonly approvedBySeatId: string | null;
  readonly idempotencyKey: string;
}

/** Data contract for PaymentRecord. */
export interface PaymentRecord {
  readonly id: string;
  readonly invoiceId: string;
  readonly clientId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly method: 'ach' | 'check' | 'wire' | 'card' | 'trust-transfer';
  readonly reference: string;
}

/** Data contract for CreditMemo. */
export interface CreditMemo {
  readonly id: string;
  readonly invoiceId: string;
  readonly clientId: string;
  readonly date: string;
  readonly amountCents: number;
  readonly reason: string;
}

/** Data contract for TrustTransaction. */
export interface TrustTransaction {
  readonly id: string;
  readonly clientId: string;
  readonly date: string;
  readonly type: TrustTxType;
  /** Positive for deposit; negative for disbursement, refund, or transfer-to-operating. */
  readonly deltaCents: number;
  readonly runningBalanceCents: number;
  readonly invoiceId: string | null;
  readonly reference: string;
  readonly memo: string;
  readonly approvedBySeatId: string | null;
}

/** Data contract for AuditLogEvent. */
export interface AuditLogEvent {
  readonly seq: number;
  readonly ts: string;
  readonly action: string;
  readonly seatId: string | null;
  readonly refId: string;
  readonly prevHash: string;
  readonly hash: string;
}

/** Data contract for TimeBillingLedger. */
export interface TimeBillingLedger {
  readonly schemaVersion: '1.0.0';
  readonly nextInvoiceSeq: number;
  readonly clients: ClientRecord[];
  readonly staff: StaffMember[];
  readonly rateOverrides: RateOverride[];
  readonly engagements: Engagement[];
  readonly milestones: FixedFeeMilestone[];
  readonly activeTimers: ActiveTimer[];
  readonly timeEntries: TimeEntry[];
  readonly expenses: ExpenseEntry[];
  readonly wipAdjustments: WipAdjustment[];
  readonly invoices: Invoice[];
  readonly payments: PaymentRecord[];
  readonly creditMemos: CreditMemo[];
  readonly trustTransactions: TrustTransaction[];
  readonly auditLog: AuditLogEvent[];
}
