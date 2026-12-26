/**
 * Multi-year client billing file catalog, YoY rollover links, and binder archive types.
 * Money fields are integer cents. Year counters reset to 0 (JSON-safe equivalent of 0n).
 */
import type {
  Engagement,
  ExpenseEntry,
  Invoice,
  PaymentRecord,
  RateOverride,
  TrustTransaction,
} from '../domain/types-billing.ts';
import type { EvergreenRetainer, RecurringFeeSchedule } from '../domain/types-practice.ts';
import type { TimeEntry } from '../domain/types.ts';

/** Nested client-file record that may omit clientId/engagementId for backward-compatible handoff. */
export type ClientFileLinked<T> = Omit<T, 'clientId' | 'engagementId'> & {
  readonly clientId?: string | null;
  readonly engagementId?: string | null;
};

export const CLIENT_ARCHIVE_SCHEMA = 'sovereign.time-billing.client-archive.v1' as const;
export const CLIENT_FILE_SCHEMA = '1.0.0' as const;

/** Client profile carried forward on YoY rollover. */
export interface ClientBillingProfile {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly taxId: string;
  readonly active: boolean;
  readonly createdAt: string;
  readonly clientId?: string;
  readonly engagementId?: string;
}

/** Explicit YoY rollover audit row stored on the target-year file. */
export interface ClientBillingRolloverAudit {
  readonly action: 'yoy-rollover';
  readonly clientId: string;
  readonly sourceYear: number;
  readonly targetYear: number;
  readonly sourceFileId: string;
  readonly targetFileId: string;
  readonly openingTrustCents: number;
  readonly hash: string;
}

/** One billing-year client file. Unknown fields are preserved by additive migration. */
export interface ClientBillingFile {
  readonly schemaVersion: string;
  readonly fileId: string;
  readonly year: number;
  readonly clientId?: string;
  readonly engagementId?: string;
  readonly profile: ClientBillingProfile;
  readonly rateCards: readonly ClientFileLinked<RateOverride>[];
  readonly engagements: readonly ClientFileLinked<Engagement>[];
  readonly recurringFees: readonly ClientFileLinked<RecurringFeeSchedule>[];
  readonly evergreenRetainers: readonly ClientFileLinked<EvergreenRetainer>[];
  readonly timeEntries: readonly ClientFileLinked<TimeEntry>[];
  readonly expenses?: readonly ClientFileLinked<ExpenseEntry>[];
  readonly invoices: readonly ClientFileLinked<Invoice>[];
  readonly payments?: readonly ClientFileLinked<PaymentRecord>[];
  readonly trustLedger: readonly ClientFileLinked<TrustTransaction>[];
  readonly trustOpeningBalanceCents: number;
  readonly billedWipCents: number;
  readonly realizationBps: number;
  readonly rolledFromYear?: number;
  readonly rolloverAudit?: readonly ClientBillingRolloverAudit[];
  readonly [unknownField: string]: unknown;
}

/** In-memory multi-year catalog queried by clientId. */
export interface ClientBillingStore {
  readonly files: readonly ClientBillingFile[];
  readonly rollovers: readonly BillingRolloverLink[];
  readonly [unknownField: string]: unknown;
}

/** Immutable link recording one idempotent YoY rollover. */
export interface BillingRolloverLink {
  readonly clientId: string;
  readonly sourceYear: number;
  readonly targetYear: number;
  readonly sourceFileId: string;
  readonly targetFileId: string;
  readonly carriedEngagementIds: readonly string[];
  readonly openingTrustCents: number;
  readonly hash: string;
}

/** Input for rolling a client billing file into a later year. */
export interface RolloverClientBillingYearInput {
  readonly clientId: string;
  readonly sourceYear: number;
  readonly targetYear?: number;
}

/** Result of an idempotent YoY client billing rollover. */
export interface RolloverClientBillingYearResult {
  readonly alreadyRolledOver: boolean;
  readonly store: ClientBillingStore;
  readonly file: ClientBillingFile;
  readonly link: BillingRolloverLink;
  readonly carriedForwardEngagementIds: readonly string[];
  readonly openingTrustCents: number;
}

/** Per-artifact SHA-256 digest recorded on a client-binder archive. */
export interface ClientArchiveArtifactDigest {
  readonly id: string;
  readonly kind: string;
  readonly sha256: string;
}

/** Portable client-binder archive with canonical SHA-256 integrity. */
export interface ClientBillingArchive {
  readonly schemaVersion: typeof CLIENT_ARCHIVE_SCHEMA;
  readonly clientId: string;
  readonly years: readonly number[];
  readonly billingFiles: readonly unknown[];
  readonly engagements: readonly unknown[];
  readonly invoices: readonly unknown[];
  readonly trustLedgers: readonly unknown[];
  readonly rolloverLinks: readonly BillingRolloverLink[];
  readonly artifacts: readonly ClientArchiveArtifactDigest[];
  readonly manifestSha256: string;
}

/** Fail-closed archive verification outcome. */
export interface ClientBillingArchiveVerification {
  readonly ok: true;
  readonly clientId: string;
  readonly manifestSha256: string;
}
