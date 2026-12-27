/**
 * sovereign-time-billing public entrypoint.
 * Works 100% standalone AND bolts into sovereign-accounting via sovereign.module.v1.
 */
export {
  DEFAULT_TIME_ZONE, TimeBillingError, assertCents, assertIanaTimeZone, assertInSet, assertInsideRoot,
  assertIsoDate, assertIsoTimestamp, assertNonEmptyText, assertNonNegativeCents, assertPositiveCents,
  assertPositiveInt, assertSafeId, computeElapsedRawSeconds, computePercentBps, computeSecondsAmountCents,
  computeTimeAmountCents, daysBetweenIsoDates, encodeCsv, ensureSafeDir, fail, formatCents, formatCsvCell,
  formatPercentBps, neutralizeCsvCell, parseJsonSafe, parseMoneyToCents, readBoundedUtf8,
  roundSecondsToIncrementMinutes, sumCents, toLocalDateInZone, writeJsonAtomic, writeTextAtomic,
  type TimeBillingErrorCode,
} from './core/index.ts';
export {
  SOVEREIGN_MODULE_CONTRACT, TIME_BILLING_CONTRACT_TAG, TIME_BILLING_MANIFEST, assertSeatPermission,
  assertSegregationOfDuties, canPerformAction, createStandaloneContext, resolveModuleDataDir,
  type ContextSeatRole, type ModuleManifest, type SuiteContextState, type TimeBillingAction, type TimeBillingModuleId,
} from './module-contract/index.ts';
export {
  GL_SYNC_CONTRACT, OVERHEAD_CLIENT_ID, OVERHEAD_CODE_ID, OVERHEAD_ENGAGEMENT_ID, SOURCE_PRIORITY,
  addBillingCode, addClient, addEngagement, addExpense, addMilestone, addStaff, addTimeEntry, addWorkTarget,
  adjustBilledTime, appendAuditEvent, applyBusinessPreset, applyOwnerWipBillingAction, approveInvoice,
  approveWorkTarget, archiveBillingCode, batchGenerateInvoices, buildAccountingCostingHandoff, buildClientStatement,
  buildIntervalSlice, buildReviewQueueSummary, buildWipWorkbenchRow, carveOutTimeEntry, computeArAging,
  computeAuditHash, computeClientProfitability, computeDailyBilledSummary, computePaidTimeReconciliation,
  computeSeparatedRealization, computeStaffMetrics, computeTargetFeeCents, createDefaultSettings,
  createEmptyLedger, decideWipAdjustment, enforceTimelineInsert, ensureInternalOverhead, exportGlJournalCsv,
  generateEngagementInvoice, generateGlJournalEntries, getBusinessPreset, getClientTrustBalanceCents,
  getEngagementTrustBalanceCents,
  getEngagementWip, getTotalTrustLiabilityCents, interruptActiveWork, isActiveTimelineEntry, issueCreditMemo,
  listBusinessPresets, loadLedger, proposeWipAdjustment, reactivateBillingCode, reallocateTimeEntry,
  recordActivityHeartbeat, recordPayment, recordTimeAdjustment, recordTrustDeposit, recordTrustDisbursement,
  recoverCrashedSessions, invoiceDisplayStatus, renderInvoiceHtml, resolveBillingRateCents, resolveIdleGap, resolveRateForWork,
  resolveRunawayEntry, resumeInterruptedWork, saveLedger, setEngagementBenchmark, setRateOverride, setWipHoldState,
  startPassiveSession, startTimer, stopPassiveSession, stopTimer, transferTrustToOperating,
  transitionTimeReviewState, updateSettings, verifyAuditChain, verifyTrustInvariants,
  FIRM_TRUST_BUFFER_ID,
  type AccountingCostingRow, type ActiveTimer, type AddBillingCodeInput, type AddClientInput, type AddEngagementInput,
  type AddExpenseInput, type AddMilestoneInput, type AddStaffInput, type AddTimeEntryInput, type AddWorkTargetInput,
  type AdjustBilledTimeInput, type ApprovalStatus, type ArAgingRow, type AuditLogEvent, type BillingCode,
  type BillingCodeCategory, type BillingModel, type BusinessPresetDefinition, type BusinessPresetId,
  type CarveOutInput, type CarveOutResult, type ClientProfitabilityRow, type ClientRecord, type ClientStatement,
  type CreditMemo, type DailyBilledRow, type Engagement, type EngagementBenchmark, type EngagementStatus,
  type EngagementType, type EngagementWipSummary, type ExpenseEntry, type FixedFeeMilestone, type GenerateInvoiceInput,
  type GlJournalEntry, type GlJournalLine, type IdleGapPrompt, type IdleResolutionAction, type IntegrityFlag,
  type InterruptWorkInput, type InterruptWorkResult, type InterruptedSession, type Invoice, type InvoiceDiscount,
  type InvoiceDiscountReason, type InvoiceLine, type InvoiceStatus, type IssueCreditMemoInput,
  type OwnerBillingActionInput, type PaidTimeReconciliationRow, type PassiveSession, type PaymentRecord,
  type ProposeWipAdjustmentInput, type RateLookupQuery, type RateOverride, type ReallocateTimeInput,
  type RecordActivityHeartbeatInput, type RecordAdjustmentInput, type RecordPaymentInput, type ResolveIdleGapInput,
  type ResolveRunawayInput, type ReviewQueueItem, type ReviewQueueSummary, type RunawayResolutionAction,
  type ScopeStatus, type SeparatedRealizationReport, type SetEngagementBenchmarkInput, type SetRateOverrideInput,
  type StaffMember, type StaffMetricsRow, type StartPassiveSessionInput, type StartTimerInput,
  type TimeAdjustmentAction, type TimeAdjustmentRecord, type TimeBillingLedger, type TimeBillingSettings,
  type TimeEntry, type TimeEntrySource, type TimeReviewState, type TrustDepositInput, type TrustDisbursementInput,
  type TrustTransaction, type TrustTransferToOperatingInput, type TrustTxType, type UpdateSettingsInput,
  type WipAdjustment, type WipAdjustmentReason, type WipWorkbenchRow, type WorkLocation, type WorkTargetKind,
  type WorkTargetNode, type WorkTargetStatus,
} from './domain/index.ts';
export {
  SOVEREIGN_DARK_TOKENS, assertLoopbackHost, createTimeBillingServer, escapeHtml, renderDashboardHtml, renderSovereignEmblemSvg,
  startTimeBillingServer, type TimeBillingServerOptions,
} from './ui/index.ts';
export {
  ENTITY_PROFILE_FILENAME, ENTITY_PROFILE_MAX_BYTES, ENTITY_PROFILE_SCHEMA, entityProfileDisplayName,
  maskAccountLast4, maskEinTin, maskEntityProfile, parseEntityProfile, readEntityProfileFile,
  redactEinTinText, writeEntityProfileFile,
  type EntityProfile, type EntityProfileAddress, type EntityProfileRegistration, type MaskedEntityProfile,
} from './support/entity-profile.ts';
export {
  activeGrants, appendAttributedAuditEvent, approveAccessElevation, assignEngagementReviewer, denyAccessElevation,
  detectAccessAnomalies, endAccessSession, listElevationRequests, queryScopedRealization, queryScopedStaff,
  queryScopedStaffMetrics, queryScopedTimeEntries, queryScopedWip, recordAccessEvent, registerAccessSeat,
  requestAccessElevation, resolveActor, resolveWorkstation, sanitizeWorkstation,
  type AccessAnomaly, type AccessElevationRequest, type AccessRole, type AccessSeat, type ScopedQuery, type ScopedWipRow,
} from './domain/index.ts';
export {
  absorbTrustBankFee, addCalendarMonths, addEvergreenRetainer, addRecurringFee, advanceCadenceDate,
  allocateInvoiceSplitCents, assertThreeWayTrustBalanced, billDueRecurringFees, classifyStaleTrustChecks,
  clearTrustOutstandingCheck, computeFirmAnalytics, computeProgressBillingStatus, computeThreeWayTrustReconciliation,
  computeUnbilledWipAging, depositFirmTrustBuffer, exportFirmAnalytics, exportFirmAnalyticsCsv, exportThreeWayTrustCsv,
  exportThreeWayTrustReconciliation, fulfillReplenishmentRequest, getFirmTrustBufferCents, invoiceReplenishmentRequest,
  recordTrustBankStatement, recordTrustOutstandingCheck, renderFirmAnalyticsHtml, renderThreeWayTrustHtml,
  scanEvergreenReplenishment, setProgressBudget, setRecurringFeeStatus,
  type AddEvergreenRetainerInput, type AddRecurringFeeInput, type EvergreenRetainer, type FirmAnalyticsReport,
  type FirmTrustBufferDepositInput, type InvoiceSplitAllocation, type InvoiceSplitShare, type MarginRow,
  type ProgressBillingStatus, type ProgressBudget, type RecordTrustBankStatementInput, type RecordTrustOutstandingCheckInput,
  type RecurringFeeSchedule, type ReplenishmentActionInput, type ReplenishmentRequest, type ReportExportFormat,
  type SetProgressBudgetInput, type StaleTrustCheck, type ThreeWayTrustReconciliation, type TrustBankFeeInput,
  type TrustBankStatement, type TrustOutstandingCheck, type TrustSubledgerRow, type WipAgingBuckets,
} from './domain/index.ts';
export {
  CLIENT_ARCHIVE_SCHEMA, CLIENT_FILE_SCHEMA, canonicalize, createEmptyClientBillingStore,
  exportClientBillingArchive, findClientBillingFile, listClientBillingFiles, listClientYears,
  loadClientBillingStore, migrateBillingClientCatalog, migrateBillingClientFile, migrateBillingLedgerAdditive,
  rolloverClientBillingFile, rolloverClientBillingYear, saveClientBillingStore, sha256Canonical,
  snapshotClientBillingFile, snapshotClientBillingStore, verifyClientBillingArchive,
  type BillingRolloverLink, type ClientBillingArchive, type ClientBillingArchiveVerification,
  type ClientBillingFile, type ClientBillingStore, type RolloverClientBillingYearInput,
  type RolloverClientBillingYearResult,
} from './client/index.ts';
export {
  computeChangelogDelta, computeManifestDelta, parseChangelog,
  type ChangelogDelta, type ChangelogVersionDelta,
} from './support/changelog-delta.ts';
export {
  EMBEDDED_LICENSE_PUBLIC_KEY, embeddedLicensePublicKeyBytes, embeddedLicensePublicKeySha256,
  rawEd25519PublicKeyToSpki, resolveLicensePublicKey,
} from './support/license-public-key.ts';
export {
  issuedAtIsoDate, readVerifiedLicenseMeta, skuCoversTimeBilling, timeBillingGateFailure, updateWindowThrough,
  type ProductGateFailure, type VerifiedLicenseMeta,
} from './support/product-entitlement.ts';
export {
  activateLicenseKey, deactivateLicenseKey, getActiveLicenseStatus, licenseKeyFingerprint,
  LICENSE_PERPETUAL_NOTICE, type ActiveLicenseStatus,
} from './support/license-store.ts';
export { loadLicensePublicKey, verifyLicenseEntitlement } from './support/licensing.ts';
export { parseChangelog as parseKeepAChangelog } from './support/changelog-parse.ts';
export {
  dismissWhatsNew, loadWhatsNewState, markWhatsNewSeen, saveWhatsNewState, shouldShowWhatsNew,
  type WhatsNewState,
} from './support/whats-new.ts';
