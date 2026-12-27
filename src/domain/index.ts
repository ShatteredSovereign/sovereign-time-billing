/**
 * Domain layer barrel export.
 */
export type {
  ActiveTimer,
  ApprovalStatus,
  AuditLogEvent,
  BillingCode,
  BillingCodeCategory,
  BillingModel,
  BusinessPresetDefinition,
  BusinessPresetId,
  ClientRecord,
  CreditMemo,
  Engagement,
  EngagementBenchmark,
  EngagementStatus,
  EngagementType,
  ExpenseEntry,
  FixedFeeMilestone,
  IdleGapPrompt,
  IdleResolutionAction,
  IntegrityFlag,
  InterruptedSession,
  Invoice,
  InvoiceDiscount,
  InvoiceDiscountReason,
  InvoiceLine,
  InvoiceStatus,
  PassiveSession,
  PaymentRecord,
  RateOverride,
  RunawayResolutionAction,
  ScopeStatus,
  StaffMember,
  TimeAdjustmentAction,
  TimeAdjustmentRecord,
  TimeBillingLedger,
  TimeBillingSettings,
  TimeEntry,
  TimeEntrySource,
  TimeReviewState,
  TrustTransaction,
  TrustTxType,
  WipAdjustment,
  WipAdjustmentReason,
  WorkLocation,
  WorkTargetKind,
  WorkTargetNode,
  WorkTargetStatus,
} from './types.ts';
export {
  appendAuditEvent,
  computeAuditHash,
  createDefaultSettings,
  createEmptyLedger,
  loadLedger,
  saveLedger,
  verifyAuditChain,
} from './store.ts';
export { resolveBillingRateCents, resolveRateForWork, type RateLookupQuery } from './rates.ts';
export {
  applyBusinessPreset,
  getBusinessPreset,
  listBusinessPresets,
  updateSettings,
  type UpdateSettingsInput,
} from './presets.ts';
export {
  OVERHEAD_CLIENT_ID,
  OVERHEAD_CODE_ID,
  OVERHEAD_ENGAGEMENT_ID,
  addBillingCode,
  addWorkTarget,
  approveWorkTarget,
  archiveBillingCode,
  ensureInternalOverhead,
  reactivateBillingCode,
  type AddBillingCodeInput,
  type AddWorkTargetInput,
} from './codes.ts';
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
  SOURCE_PRIORITY,
  buildIntervalSlice,
  enforceTimelineInsert,
  isActiveTimelineEntry,
  recordTimeAdjustment,
  type RecordAdjustmentInput,
} from './timeline.ts';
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
  adjustBilledTime,
  carveOutTimeEntry,
  resolveRunawayEntry,
  transitionTimeReviewState,
  type AdjustBilledTimeInput,
  type CarveOutInput,
  type CarveOutResult,
  type ResolveRunawayInput,
} from './adjustments.ts';
export {
  interruptActiveWork,
  resumeInterruptedWork,
  startPassiveSession,
  stopPassiveSession,
  type InterruptWorkInput,
  type InterruptWorkResult,
  type StartPassiveSessionInput,
} from './capture.ts';
export {
  recordActivityHeartbeat,
  recoverCrashedSessions,
  resolveIdleGap,
  type RecordActivityHeartbeatInput,
  type ResolveIdleGapInput,
} from './heartbeat.ts';
export {
  buildAccountingCostingHandoff,
  buildReviewQueueSummary,
  computeDailyBilledSummary,
  computePaidTimeReconciliation,
  type AccountingCostingRow,
  type DailyBilledRow,
  type PaidTimeReconciliationRow,
  type ReviewQueueItem,
  type ReviewQueueSummary,
} from './billing-increments.ts';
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
export { invoiceDisplayStatus, renderInvoiceHtml } from './invoice-html.ts';
export {
  FIRM_TRUST_BUFFER_ID,
  engagementHasTrustAllocation,
  getClientTrustBalanceCents,
  getEngagementTrustBalanceCents,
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

export {
  applyOwnerWipBillingAction,
  buildWipWorkbenchRow,
  computeTargetFeeCents,
  setEngagementBenchmark,
  type OwnerBillingActionInput,
  type SetEngagementBenchmarkInput,
  type WipWorkbenchRow,
} from './workbench.ts';
export {
  computeSeparatedRealization,
  reallocateTimeEntry,
  setWipHoldState,
  type ReallocateTimeInput,
  type SeparatedRealizationReport,
} from './workbench-ops.ts';

export * from './index-access.ts';
export * from './index-practice.ts';
