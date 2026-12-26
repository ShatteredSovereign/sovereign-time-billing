/**
 * Carry-forward helpers for YoY billing client-file rollover.
 * Prior-year invoices and trust ledgers stay on the source file.
 */
import { deepCopySafe } from './copy.ts';
import { sha256Canonical } from './canonical.ts';
import { fileOwnerId, scopeClientFile } from './file-scope.ts';
import {
  carryOpenInvoices,
  carryOpenPayments,
  carryUnbilledExpenses,
  carryUnbilledTime,
} from './rollover-open.ts';
import type { Engagement, RateOverride, TrustTransaction } from '../domain/types-billing.ts';
import type { EvergreenRetainer, RecurringFeeSchedule } from '../domain/types-practice.ts';
import type {
  ClientBillingFile,
  ClientBillingProfile,
  ClientBillingRolloverAudit,
  ClientFileLinked,
} from './types.ts';

const ZERO_CENTS = 0;

function isActiveStatus(status: string | undefined): boolean {
  return status === undefined || status === 'active';
}

function remapId(id: string, targetYear: number): string {
  return `${id}:y${targetYear}`;
}

function remapEngagementId(id: string | null | undefined, targetYear: number): string | null | undefined {
  if (id === undefined) return undefined;
  if (id === null || id.length === 0) return null;
  return remapId(id, targetYear);
}

function remapRequiredId(id: string | null | undefined, fallback: string, targetYear: number): string {
  return remapId(id ?? fallback, targetYear);
}

/** Active recurring engagements carried into the next year with remapped ids. */
export function carryEngagements(
  engagements: readonly ClientFileLinked<Engagement>[],
  targetYear: number,
): ClientFileLinked<Engagement>[] {
  return engagements
    .filter((row) => isActiveStatus(row.status))
    .map((row) => {
      const copied = deepCopySafe(row) as ClientFileLinked<Engagement>;
      return { ...copied, id: remapId(row.id, targetYear), taxYear: targetYear, status: 'active' };
    });
}

/** Standard rate cards carried forward with remapped engagement bindings. */
export function carryRateCards(
  cards: readonly ClientFileLinked<RateOverride>[],
  targetYear: number,
): ClientFileLinked<RateOverride>[] {
  return cards.map((row) => {
    const copied = deepCopySafe(row) as ClientFileLinked<RateOverride>;
    return { ...copied, id: remapId(row.id, targetYear), engagementId: remapEngagementId(row.engagementId, targetYear) ?? null };
  });
}

/** Active recurring retainers carried forward with remapped ids. */
export function carryRecurringFees(
  rows: readonly ClientFileLinked<RecurringFeeSchedule>[],
  targetYear: number,
): ClientFileLinked<RecurringFeeSchedule>[] {
  return rows
    .filter((row) => isActiveStatus(row.status))
    .map((row) => {
      const copied = deepCopySafe(row) as ClientFileLinked<RecurringFeeSchedule>;
      return {
        ...copied,
        id: remapId(row.id, targetYear),
        engagementId: remapRequiredId(row.engagementId, row.id, targetYear),
        lastBilledInvoiceId: null,
      };
    });
}

/** Active evergreen retainers carried forward with remapped ids. */
export function carryEvergreen(
  rows: readonly ClientFileLinked<EvergreenRetainer>[],
  targetYear: number,
): ClientFileLinked<EvergreenRetainer>[] {
  return rows
    .filter((row) => isActiveStatus(row.status))
    .map((row) => {
      const copied = deepCopySafe(row) as ClientFileLinked<EvergreenRetainer>;
      return { ...copied, id: remapId(row.id, targetYear), engagementId: remapRequiredId(row.engagementId, row.id, targetYear) };
    });
}

function lastOwnedTrustBalance(file: ClientBillingFile): number | undefined {
  if (file.trustLedger.length === 0) return undefined;
  const last = file.trustLedger[file.trustLedger.length - 1];
  if (last !== undefined && Number.isSafeInteger(last.runningBalanceCents)) return last.runningBalanceCents;
  return file.trustLedger.reduce((sum, row) => sum + row.deltaCents, ZERO_CENTS);
}

/** Ending trust/retainer balance from client-owned year-file ledger rows only. */
export function endingTrustBalanceCents(file: ClientBillingFile): number {
  const owned = scopeClientFile(file, fileOwnerId(file));
  const fromLedger = lastOwnedTrustBalance(owned);
  if (fromLedger !== undefined) return fromLedger;
  return owned.trustOpeningBalanceCents;
}

/** Opening trust entry posted only on the target-year file. */
export function buildOpeningTrustEntry(
  clientId: string,
  targetYear: number,
  openingCents: number,
  sourceYear: number,
): TrustTransaction {
  return {
    id: `tr-open:${clientId}:${targetYear}`,
    clientId,
    date: `${targetYear}-01-01`,
    type: 'deposit',
    deltaCents: openingCents,
    runningBalanceCents: openingCents,
    invoiceId: null,
    reference: `YOY-OPENING-${sourceYear}-${targetYear}`,
    memo: `YoY rollover opening balance from ${sourceYear}`,
    approvedBySeatId: null,
  };
}

function optionalIds(source: ClientBillingFile): Partial<ClientBillingFile> {
  return {
    ...(source.clientId !== undefined ? { clientId: source.clientId } : {}),
    ...(source.engagementId !== undefined ? { engagementId: source.engagementId } : {}),
  };
}

function carryProfile(profile: ClientBillingProfile): ClientBillingProfile {
  return deepCopySafe(profile) as ClientBillingProfile;
}

function carriedEngagementIdSet(engagements: readonly ClientFileLinked<Engagement>[]): Set<string> {
  return new Set(engagements.filter((row) => isActiveStatus(row.status)).map((row) => row.id));
}

function rolledOpenItems(source: ClientBillingFile, targetYear: number): Pick<
  ClientBillingFile,
  'timeEntries' | 'invoices' | 'expenses' | 'payments'
> {
  const carried = carriedEngagementIdSet(source.engagements);
  const invoices = carryOpenInvoices(source.invoices, carried, targetYear);
  const openIds = new Set(invoices.map((row) => row.id));
  return {
    timeEntries: carryUnbilledTime(source.timeEntries, carried, targetYear),
    invoices,
    expenses: carryUnbilledExpenses(source.expenses ?? [], carried, targetYear),
    payments: carryOpenPayments(source.payments ?? [], openIds),
  };
}

/** Builds the next-year client file from a prior-year source without mutating source. */
export function buildRolledBillingFile(source: ClientBillingFile, targetYear: number): ClientBillingFile {
  const clientId = fileOwnerId(source);
  const owned = scopeClientFile(source, clientId);
  const copied = deepCopySafe(owned) as ClientBillingFile & Record<string, unknown>;
  const opening = endingTrustBalanceCents(owned);
  const fileId = `billing:${clientId}:${targetYear}`;
  const audit = buildRolloverAudit(owned, fileId, targetYear, opening);
  return {
    ...copied,
    ...optionalIds(owned),
    schemaVersion: owned.schemaVersion,
    fileId,
    year: targetYear,
    profile: carryProfile(owned.profile),
    rateCards: carryRateCards(owned.rateCards, targetYear),
    engagements: carryEngagements(owned.engagements, targetYear),
    recurringFees: carryRecurringFees(owned.recurringFees, targetYear),
    evergreenRetainers: carryEvergreen(owned.evergreenRetainers, targetYear),
    ...rolledOpenItems(owned, targetYear),
    trustLedger: [buildOpeningTrustEntry(clientId, targetYear, opening, owned.year)],
    trustOpeningBalanceCents: opening,
    billedWipCents: ZERO_CENTS,
    realizationBps: ZERO_CENTS,
    rolledFromYear: owned.year,
    rolloverAudit: [audit],
  };
}

function buildRolloverAudit(
  source: ClientBillingFile,
  targetFileId: string,
  targetYear: number,
  openingTrustCents: number,
): ClientBillingRolloverAudit {
  const base = {
    action: 'yoy-rollover' as const,
    clientId: source.clientId ?? source.profile.id,
    sourceYear: source.year,
    targetYear,
    sourceFileId: source.fileId,
    targetFileId,
    openingTrustCents,
  };
  return { ...base, hash: sha256Canonical(base) };
}
