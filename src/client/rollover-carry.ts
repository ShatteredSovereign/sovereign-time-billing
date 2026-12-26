/**
 * Carry-forward helpers for YoY billing client-file rollover.
 * Prior-year invoices and trust ledgers stay on the source file.
 */
import { deepCopySafe } from './copy.ts';
import { sha256Canonical } from './canonical.ts';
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

/** Ending trust/retainer balance from a year-file ledger. */
export function endingTrustBalanceCents(file: ClientBillingFile): number {
  if (file.trustLedger.length === 0) return file.trustOpeningBalanceCents;
  const last = file.trustLedger[file.trustLedger.length - 1];
  if (last !== undefined && Number.isSafeInteger(last.runningBalanceCents)) return last.runningBalanceCents;
  return file.trustLedger.reduce((sum, row) => sum + row.deltaCents, ZERO_CENTS);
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

/** Builds the next-year client file from a prior-year source without mutating source. */
export function buildRolledBillingFile(source: ClientBillingFile, targetYear: number): ClientBillingFile {
  const copied = deepCopySafe(source) as ClientBillingFile & Record<string, unknown>;
  const clientId = source.clientId ?? source.profile.id;
  const opening = endingTrustBalanceCents(source);
  const fileId = `billing:${clientId}:${targetYear}`;
  const audit = buildRolloverAudit(source, fileId, targetYear, opening);
  return {
    ...copied,
    ...optionalIds(source),
    schemaVersion: source.schemaVersion,
    fileId,
    year: targetYear,
    profile: carryProfile(source.profile),
    rateCards: carryRateCards(source.rateCards, targetYear),
    engagements: carryEngagements(source.engagements, targetYear),
    recurringFees: carryRecurringFees(source.recurringFees, targetYear),
    evergreenRetainers: carryEvergreen(source.evergreenRetainers, targetYear),
    timeEntries: [],
    invoices: [],
    trustLedger: [buildOpeningTrustEntry(clientId, targetYear, opening, source.year)],
    trustOpeningBalanceCents: opening,
    billedWipCents: ZERO_CENTS,
    realizationBps: ZERO_CENTS,
    rolledFromYear: source.year,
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
