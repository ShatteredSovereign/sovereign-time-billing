/**
 * Atomic local JSON store with SHA-256 hash-chained audit trail (FM-006, FM-014, FM-024).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { GENESIS_HASH, computeAuditRowHash } from './audit-chain.ts';
export { appendAuditEvent, appendAttributedAuditRow, computeAuditHash, computeAuditRowHash, type AppendAuditInput, type AuditAttribution } from './audit-chain.ts';
import {
  DEFAULT_TIME_ZONE,
  assertInsideRoot,
  ensureSafeDir,
  fail,
  parseJsonSafe,
  readBoundedUtf8,
  writeJsonAtomic,
} from '../core/index.ts';
import { migrateBillingLedgerAdditive } from '../client/migrate-ledger.ts';
import type { TimeBillingLedger, TimeBillingSettings, TimeEntry } from './types.ts';

const LEDGER_FILENAME = 'ledger.json';
const SECONDS_PER_MINUTE = 60;
const DEFAULT_FIRM_RATE_CENTS = 20_000;
const DEFAULT_INCREMENT_MINUTES = 6;
const DEFAULT_MIN_CAPTURE_SECONDS = 15;
const DEFAULT_MAX_SESSION_SECONDS = 28_800;
const DEFAULT_IDLE_THRESHOLD_SECONDS = 900;
const DEFAULT_MAX_DAILY_MANUAL_MINUTES = 960;
const DEFAULT_LARGE_ADJUSTMENT_MINUTES = 30;

/** Create default firm-level hybrid time & billing settings. */
export function createDefaultSettings(): TimeBillingSettings {
  return {
    timeZone: DEFAULT_TIME_ZONE,
    preset: 'cpa_firm',
    firmDefaultRateCents: DEFAULT_FIRM_RATE_CENTS,
    billingIncrementMinutes: DEFAULT_INCREMENT_MINUTES,
    minCaptureSeconds: DEFAULT_MIN_CAPTURE_SECONDS,
    maxSessionSeconds: DEFAULT_MAX_SESSION_SECONDS,
    idleThresholdSeconds: DEFAULT_IDLE_THRESHOLD_SECONDS,
    maxDailyManualMinutes: DEFAULT_MAX_DAILY_MANUAL_MINUTES,
    largeAdjustmentThresholdMinutes: DEFAULT_LARGE_ADJUSTMENT_MINUTES,
  };
}

/** Create an empty initialized Time & Billing ledger. */
export function createEmptyLedger(): TimeBillingLedger {
  return {
    schemaVersion: '1.0.0',
    nextInvoiceSeq: 1,
    settings: createDefaultSettings(),
    clients: [],
    staff: [],
    rateOverrides: [],
    billingCodes: [],
    engagements: [],
    workTargets: [],
    milestones: [],
    activeTimers: [],
    passiveSessions: [],
    pendingIdlePrompts: [],
    interruptedSessions: [],
    timeEntries: [],
    timeAdjustments: [],
    expenses: [],
    wipAdjustments: [],
    invoices: [],
    payments: [],
    creditMemos: [],
    trustTransactions: [],
    auditLog: [],
    accessSeats: [],
    engagementAssignments: [],
    accessElevations: [],
    recurringFees: [],
    evergreenRetainers: [],
    replenishmentRequests: [],
    progressBudgets: [],
    trustBankStatements: [],
    trustOutstandingChecks: [],
    firmProfile: null,
  };
}

/** Verify the entire SHA-256 hash chain of the ledger audit log. */
export function verifyAuditChain(ledger: TimeBillingLedger): boolean {
  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < ledger.auditLog.length; i += 1) {
    const row = ledger.auditLog[i];
    if (row === undefined) return false;
    if (row.seq !== i + 1 || row.prevHash !== expectedPrev) return false;
    const recomputed = computeAuditRowHash(row);
    if (row.hash !== recomputed) return false;
    expectedPrev = row.hash;
  }
  return true;
}

function buildEntryDefaults(raw: Partial<TimeEntry>, fallbackTz: string): Partial<TimeEntry> {
  const mins = typeof raw.minutes === 'number' ? raw.minutes : 0;
  const date = typeof raw.date === 'string' ? raw.date : '';
  const reviewState = raw.invoiceId !== null && raw.invoiceId !== undefined ? 'billed' : 'approved';
  return {
    localDate: date, timeZone: fallbackTz, startedAt: null, endedAt: null,
    rawSeconds: mins * SECONDS_PER_MINUTE, billedMinutes: mins, source: 'manual',
    reviewState, needsReview: false, reviewFlagReason: null, integrityFlags: [],
    idleOverrideSeconds: 0, billingCodeId: null, workTargetId: null, workLocation: null,
    crewTag: null, equipmentTag: null, wipHeld: false,
  };
}

function normalizeLegacyEntry(raw: Partial<TimeEntry>, fallbackTz: string): TimeEntry {
  return { ...buildEntryDefaults(raw, fallbackTz), ...raw } as TimeEntry;
}

function arrayOrEmpty<T>(val: readonly T[] | undefined): T[] {
  return Array.isArray(val) ? (val as readonly T[]).slice() : [];
}

function hydrateLedgerDefaults(parsed: Partial<TimeBillingLedger>): TimeBillingLedger {
  const defaults = createEmptyLedger();
  const settings: TimeBillingSettings = { ...defaults.settings, ...(parsed.settings ?? {}) };
  const entries = arrayOrEmpty(parsed.timeEntries).map((e) => normalizeLegacyEntry(e, settings.timeZone));
  return {
    ...defaults, ...parsed, settings,
    billingCodes: arrayOrEmpty(parsed.billingCodes),
    workTargets: arrayOrEmpty(parsed.workTargets),
    passiveSessions: arrayOrEmpty(parsed.passiveSessions),
    pendingIdlePrompts: arrayOrEmpty(parsed.pendingIdlePrompts),
    interruptedSessions: arrayOrEmpty(parsed.interruptedSessions),
    timeAdjustments: arrayOrEmpty(parsed.timeAdjustments),
    accessSeats: arrayOrEmpty(parsed.accessSeats),
    engagementAssignments: arrayOrEmpty(parsed.engagementAssignments),
    accessElevations: arrayOrEmpty(parsed.accessElevations),
    recurringFees: arrayOrEmpty(parsed.recurringFees),
    evergreenRetainers: arrayOrEmpty(parsed.evergreenRetainers),
    replenishmentRequests: arrayOrEmpty(parsed.replenishmentRequests),
    progressBudgets: arrayOrEmpty(parsed.progressBudgets),
    trustBankStatements: arrayOrEmpty(parsed.trustBankStatements),
    trustOutstandingChecks: arrayOrEmpty(parsed.trustOutstandingChecks),
    firmProfile: parsed.firmProfile ?? null,
    timeEntries: entries,
  };
}

/** Load or initialize a TimeBillingLedger inside a user-chosen data directory. */
export function loadLedger(dataDir: string): TimeBillingLedger {
  const safeDir = ensureSafeDir(dataDir);
  const filePath = assertInsideRoot(safeDir, LEDGER_FILENAME);
  if (!existsSync(filePath)) {
    return createEmptyLedger();
  }
  const raw = readBoundedUtf8(filePath);
  const parsed = parseJsonSafe(raw) as Partial<TimeBillingLedger> | null;
  if (parsed === null || typeof parsed !== 'object' || !Array.isArray(parsed.clients)) {
    fail('STORAGE_CORRUPT', `Invalid or unsupported ledger schema at ${filePath}`);
  }
  const migrated = migrateBillingLedgerAdditive(parsed) as Partial<TimeBillingLedger>;
  if (migrated.schemaVersion !== '1.0.0' || !Array.isArray(migrated.clients)) {
    fail('STORAGE_CORRUPT', `Invalid or unsupported ledger schema at ${filePath}`);
  }
  return hydrateLedgerDefaults(migrated);
}

/** Persist a TimeBillingLedger atomically to <dataDir>/ledger.json. */
export function saveLedger(dataDir: string, ledger: TimeBillingLedger): string {
  const safeDir = ensureSafeDir(dataDir);
  const filePath = assertInsideRoot(safeDir, LEDGER_FILENAME);
  writeJsonAtomic(filePath, ledger);
  return join(safeDir, LEDGER_FILENAME);
}
