/**
 * Recurring retainers, evergreen replenishment, progress budgets, and IOLTA bank-statement types.
 * All money fields are integer cents (FM-023).
 */

/** Cadence for recurring fixed-fee retainers and subscriptions. */
export type RecurringCadence = 'monthly' | 'quarterly';
/** Kind of recurring fixed-fee schedule. */
export type RecurringFeeKind = 'retainer' | 'subscription';
/** Lifecycle of a recurring fee schedule. */
export type RecurringFeeStatus = 'active' | 'paused' | 'cancelled';
/** Lifecycle of an evergreen retainer floor policy. */
export type EvergreenStatus = 'active' | 'paused';
/** Lifecycle of a trust replenishment request. */
export type ReplenishmentStatus = 'open' | 'invoiced' | 'fulfilled' | 'cancelled';
/** Invoice purpose distinguishing operating fees from trust replenishment notices. */
export type InvoicePurpose = 'operating' | 'trust-replenishment';

/** Recurring monthly or quarterly fixed-fee retainer or subscription. */
export interface RecurringFeeSchedule {
  readonly id: string;
  readonly clientId: string;
  readonly engagementId: string;
  readonly kind: RecurringFeeKind;
  readonly cadence: RecurringCadence;
  readonly amountCents: number;
  readonly startDate: string;
  readonly nextBillDate: string;
  readonly status: RecurringFeeStatus;
  readonly lastBilledInvoiceId: string | null;
}

/** Evergreen retainer policy: replenish when client trust drops below floor. */
export interface EvergreenRetainer {
  readonly id: string;
  readonly clientId: string;
  readonly engagementId: string;
  readonly floorCents: number;
  readonly replenishToCents: number;
  readonly status: EvergreenStatus;
}

/** Trust replenishment request generated when an evergreen floor is breached. */
export interface ReplenishmentRequest {
  readonly id: string;
  readonly clientId: string;
  readonly engagementId: string;
  readonly evergreenId: string;
  readonly date: string;
  readonly trustBalanceCents: number;
  readonly floorCents: number;
  readonly requestedCents: number;
  readonly invoiceId: string | null;
  readonly status: ReplenishmentStatus;
}

/** Engagement-level progress / fixed-fee budget for budget-vs-actual tracking. */
export interface ProgressBudget {
  readonly engagementId: string;
  readonly budgetCents: number;
  readonly budgetMinutes: number;
}

/** Monthly IOLTA bank statement facts used for three-way trust reconciliation. */
export interface TrustBankStatement {
  readonly id: string;
  readonly statementDate: string;
  readonly statementBalanceCents: number;
  readonly depositsInTransitCents: number;
  readonly outstandingChecksCents: number;
}
