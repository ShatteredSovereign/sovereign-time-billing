/**
 * Atomic local JSON store with SHA-256 hash-chained audit trail (FM-006, FM-014, FM-024).
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  assertInsideRoot,
  ensureSafeDir,
  fail,
  parseJsonSafe,
  readBoundedUtf8,
  writeJsonAtomic,
} from '../core/index.ts';
import type { AuditLogEvent, TimeBillingLedger } from './types.ts';

const LEDGER_FILENAME = 'ledger.json';
const GENESIS_HASH = '0'.repeat(64);

/** Create an empty initialized Time & Billing ledger. */
export function createEmptyLedger(): TimeBillingLedger {
  return {
    schemaVersion: '1.0.0',
    nextInvoiceSeq: 1,
    clients: [],
    staff: [],
    rateOverrides: [],
    engagements: [],
    milestones: [],
    activeTimers: [],
    timeEntries: [],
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
  return parsed as TimeBillingLedger;
}

/** Persist a TimeBillingLedger atomically to <dataDir>/ledger.json. */
export function saveLedger(dataDir: string, ledger: TimeBillingLedger): string {
  const safeDir = ensureSafeDir(dataDir);
  const filePath = assertInsideRoot(safeDir, LEDGER_FILENAME);
  writeJsonAtomic(filePath, ledger);
  return join(safeDir, LEDGER_FILENAME);
}
