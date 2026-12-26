/**
 * Billing, invoicing, AR, trust/IOLTA, and audit domain types (FM-023 integer cents).
 */

import type { EngagementBenchmark } from './types-hybrid.ts';

/** Data contract or operation for EngagementType. */
export type EngagementType = 'tax' | 'audit' | 'advisory' | 'bookkeeping';
/** Data contract or operation for BillingModel. */
export type BillingModel = 'hourly' | 'fixed-fee' | 'progress';
/** Data contract or operation for EngagementStatus. */
export type EngagementStatus = 'active' | 'on-hold' | 'completed' | 'archived';

/** Data contract or operation for WipAdjustmentReason. */
export type WipAdjustmentReason =
  | 'scope-creep'
  | 'efficiency'
  | 'client-goodwill'
  | 'fixed-fee-cap'
  | 'billing-error'
  | 'partner-discretion';

/** Data contract or operation for ApprovalStatus. */
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
/** Data contract or operation for InvoiceStatus. */
export type InvoiceStatus = 'draft' | 'approved' | 'paid' | 'void';
/** Data contract or operation for InvoiceDiscountReason. */
export type InvoiceDiscountReason = 'nonprofit' | 'legacy_client' | 'courtesy' | 'bundle' | 'custom';
/** Data contract or operation for TrustTxType. */
export type TrustTxType =
  | 'deposit'
  | 'disbursement'
  | 'refund'
  | 'transfer-to-operating'
  | 'firm-buffer-deposit'
  | 'bank-fee';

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
  readonly billingCodeId?: string | null;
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
  readonly engagementId?: string;
  readonly name: string;
  readonly type: EngagementType;
  readonly billingModel: BillingModel;
  readonly fixedFeeCents: number;
  readonly status: EngagementStatus;
  readonly taxYear: number;
  readonly createdAt: string;
  readonly benchmark?: EngagementBenchmark;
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
  readonly kind: 'time' | 'expense' | 'milestone' | 'wip-adjustment' | 'discount' | 'retainer' | 'subscription' | 'replenishment';
  readonly sourceId: string;
  readonly description: string;
  readonly amountCents: number;
}

/** Explicit commercial client discount applied separately from internal WIP write-downs. */
export interface InvoiceDiscount {
  readonly kind: 'percent' | 'flat_cents';
  readonly value: number;
  readonly reason: InvoiceDiscountReason;
  readonly memo?: string;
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
  readonly discountCents?: number;
  readonly discountReason?: InvoiceDiscountReason | null;
  readonly totalCents?: number;
  readonly creditCents: number;
  readonly paidCents: number;
  readonly balanceCents: number;
  readonly createdBySeatId: string | null;
  readonly approvedBySeatId: string | null;
  readonly idempotencyKey: string;
  /** Absent on legacy invoices; treat as operating fees. */
  readonly purpose?: 'operating' | 'trust-replenishment';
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
  readonly deltaCents: number;
  readonly runningBalanceCents: number;
  readonly invoiceId: string | null;
  readonly reference: string;
  readonly memo: string;
  readonly approvedBySeatId: string | null;
  /** Present when the posting is allocated to one engagement's trust sub-ledger. */
  readonly engagementId?: string;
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
  /** Sanitized workstation / PC hostname; absent on legacy rows written before attribution. */
  readonly workstation?: string;
  readonly clientId?: string | null;
  readonly targetStaffId?: string | null;
  readonly actorStaffId?: string | null;
}
