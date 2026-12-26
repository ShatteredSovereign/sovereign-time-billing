/**
 * Barrel export for recurring retainers, analytics, and three-way trust reconciliation.
 */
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
export { addCalendarMonths, advanceCadenceDate } from './practice-dates.ts';
export {
  addRecurringFee,
  billDueRecurringFees,
  setRecurringFeeStatus,
  type AddRecurringFeeInput,
} from './retainers.ts';
export {
  addEvergreenRetainer,
  fulfillReplenishmentRequest,
  invoiceReplenishmentRequest,
  scanEvergreenReplenishment,
  type AddEvergreenRetainerInput,
  type ReplenishmentActionInput,
} from './evergreen.ts';
export {
  computeProgressBillingStatus,
  setProgressBudget,
  type ProgressBillingStatus,
  type SetProgressBudgetInput,
} from './progress-billing.ts';
export {
  computeFirmAnalytics,
  computeUnbilledWipAging,
  type FirmAnalyticsReport,
  type MarginRow,
  type WipAgingBuckets,
} from './analytics.ts';
export {
  exportFirmAnalytics,
  exportFirmAnalyticsCsv,
  renderFirmAnalyticsHtml,
  type ReportExportFormat,
} from './analytics-export.ts';
export {
  absorbTrustBankFee,
  assertThreeWayTrustBalanced,
  classifyStaleTrustChecks,
  clearTrustOutstandingCheck,
  computeThreeWayTrustReconciliation,
  depositFirmTrustBuffer,
  getFirmTrustBufferCents,
  recordTrustBankStatement,
  recordTrustOutstandingCheck,
  type FirmTrustBufferDepositInput,
  type RecordTrustBankStatementInput,
  type RecordTrustOutstandingCheckInput,
  type ThreeWayTrustReconciliation,
  type TrustBankFeeInput,
  type TrustSubledgerRow,
} from './trust-recon.ts';
export {
  exportThreeWayTrustCsv,
  exportThreeWayTrustReconciliation,
  renderThreeWayTrustHtml,
} from './trust-recon-export.ts';
export {
  allocateInvoiceSplitCents,
  type InvoiceSplitAllocation,
  type InvoiceSplitShare,
} from './invoice-split.ts';
