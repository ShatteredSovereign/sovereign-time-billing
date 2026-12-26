/**
 * Atomic local JSON store with SHA-256 hash-chained audit trail (FM-006, FM-014, FM-024).
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_TIME_ZONE,
  assertInsideRoot,
  ensureSafeDir,
  fail,
  parseJsonSafe,
  readBoundedUtf8,
  writeJsonAtomic,
} from '../core/index.ts';
import type { AuditLogEvent, TimeBillingLedger, TimeBillingSettings, TimeEntry } from './types.ts';

const LEDGER_FILENAME = 'ledger.json';
const GENESIS_HASH = '0'.repeat(64);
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
  };
}

/** Compute SHA-256 hash for an audit log row. */
export function computeAuditHash(
  prevHash: string,
  seq: number,
  action: string,
  refId: string,
): string {
  return createHash('sha256')
    .update(`${prevHash}|${seq}|${action}|${refId}`)
    .digest('hex');
}

/** Append an immutable hash-chained audit event to the ledger. */
export function appendAuditEvent(
  ledger: TimeBillingLedger,
  action: string,
  seatId: string | null,
  refId: string,
): AuditLogEvent {
  const prev = ledger.auditLog[ledger.auditLog.length - 1];
  const prevHash = prev !== undefined ? prev.hash : GENESIS_HASH;
  const seq = ledger.auditLog.length + 1;
  const hash = computeAuditHash(prevHash, seq, action, refId);
  const event: AuditLogEvent = {
    seq,
    ts: new Date().toISOString(),
    action,
    seatId,
    refId,
    prevHash,
    hash,
  };
  ledger.auditLog.push(event);
  return event;
}

/** Verify the entire SHA-256 hash chain of the ledger audit log. */
export function verifyAuditChain(ledger: TimeBillingLedger): boolean {
  let expectedPrev = GENESIS_HASH;
  for (let i = 0; i < ledger.auditLog.length; i += 1) {
    const row = ledger.auditLog[i];
    if (row === undefined) return false;
    if (row.seq !== i + 1 || row.prevHash !== expectedPrev) return false;
    const recomputed = computeAuditHash(row.prevHash, row.seq, row.action, row.refId);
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
  if (parsed === null || typeof parsed !== 'object' || parsed.schemaVersion !== '1.0.0' || !Array.isArray(parsed.clients)) {
    fail('STORAGE_CORRUPT', `Invalid or unsupported ledger schema at ${filePath}`);
  }
  return hydrateLedgerDefaults(parsed);
}

/** Persist a TimeBillingLedger atomically to <dataDir>/ledger.json. */
export function saveLedger(dataDir: string, ledger: TimeBillingLedger): string {
  const safeDir = ensureSafeDir(dataDir);
  const filePath = assertInsideRoot(safeDir, LEDGER_FILENAME);
  writeJsonAtomic(filePath, ledger);
  return join(safeDir, LEDGER_FILENAME);
}
