/**
 * Domain layer public exports for engagements, WIP, invoicing, AR aging, Trust/IOLTA, and GL sync.
 */
export type {
  ActiveTimer,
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
  InvoiceLine,
  InvoiceStatus,
  PaymentRecord,
  RateOverride,
  StaffMember,
  TimeBillingLedger,
  TimeEntry,
  TrustTransaction,
  TrustTxType,
  WipAdjustment,
  WipAdjustmentReason,
} from './types.ts';
export {
  appendAuditEvent,
  computeAuditHash,
  createEmptyLedger,
  loadLedger,
  saveLedger,
  verifyAuditChain,
} from './store.ts';
export { resolveBillingRateCents } from './rates.ts';
export {
  addClient,
  addEngagement,
  addMilestone,
  addStaff,
  setRateOverride,
  type AddClientInput,
  type AddEngagementInput,
  type AddMilestoneInput,
  type AddStaffInput,
  type SetRateOverrideInput,
} from './engagements.ts';
export {
  addExpense,
  addTimeEntry,
  startTimer,
  stopTimer,
  type AddExpenseInput,
  type AddTimeEntryInput,
  type StartTimerInput,
} from './time-expense.ts';
export {
  computeClientProfitability,
  computeStaffMetrics,
  decideWipAdjustment,
  getEngagementWip,
  proposeWipAdjustment,
  type ClientProfitabilityRow,
  type EngagementWipSummary,
  type ProposeWipAdjustmentInput,
  type StaffMetricsRow,
} from './wip.ts';
export {
  approveInvoice,
  batchGenerateInvoices,
  generateEngagementInvoice,
  issueCreditMemo,
  recordPayment,
  type GenerateInvoiceInput,
  type IssueCreditMemoInput,
  type RecordPaymentInput,
} from './invoicing.ts';
export {
  buildClientStatement,
  computeArAging,
  type ArAgingRow,
  type ClientStatement,
} from './ar-aging.ts';
export { renderInvoiceHtml } from './invoice-html.ts';
export {
  getClientTrustBalanceCents,
  getTotalTrustLiabilityCents,
  recordTrustDeposit,
  recordTrustDisbursement,
  transferTrustToOperating,
  verifyTrustInvariants,
  type TrustDepositInput,
  type TrustDisbursementInput,
  type TrustTransferToOperatingInput,
} from './trust.ts';
export {
  GL_SYNC_CONTRACT,
  exportGlJournalCsv,
  generateGlJournalEntries,
  type GlJournalEntry,
  type GlJournalLine,
} from './gl-sync.ts';
