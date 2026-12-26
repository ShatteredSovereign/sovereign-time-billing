/**
 * Engagement-scoped IOLTA trust allocation helpers.
 */
import { assertSafeId, fail, sumCents } from '../core/index.ts';
import type { TimeBillingLedger, TrustTransaction } from './types.ts';

/** Reserved IOLTA sub-ledger for firm funds that absorb bank service charges. */
export const FIRM_TRUST_BUFFER_ID = 'firm-iolta-buffer';

/** Return a posting's engagement tag only when it is a non-empty matter allocation. */
export function trustEngagementTag(tx: TrustTransaction): string | null {
  const tag: unknown = tx.engagementId;
  return typeof tag === 'string' && tag.length > 0 ? tag : null;
}

/** Compute the engagement-allocated trust balance when that engagement has its own ledger. */
export function getEngagementTrustBalanceCents(ledger: TimeBillingLedger, engagementId: string): number {
  return sumCents(
    ledger.trustTransactions
      .filter((t) => trustEngagementTag(t) === engagementId)
      .map((t) => t.deltaCents),
  );
}

/** True when any trust posting is allocated to the engagement's own retainer ledger. */
export function engagementHasTrustAllocation(ledger: TimeBillingLedger, engagementId: string): boolean {
  return ledger.trustTransactions.some((t) => trustEngagementTag(t) === engagementId);
}

/** True when the client has any engagement-tagged trust posting (per-engagement retainer mode). */
export function clientHasEngagementTrustAllocation(ledger: TimeBillingLedger, clientId: string): boolean {
  return ledger.trustTransactions.some((t) => t.clientId === clientId && trustEngagementTag(t) !== null);
}

/** Resolve an optional engagement allocation that must belong to the trust client. */
export function optionalEngagementId(
  ledger: TimeBillingLedger,
  clientId: string,
  engagementId: string | undefined,
): string | null {
  if (engagementId === undefined) return null;
  const id = assertSafeId(engagementId, 'engagement id');
  const engagement = ledger.engagements.find((e) => e.id === id);
  if (engagement === undefined) fail('NOT_FOUND', `Engagement not found: ${id}`);
  if (engagement.clientId !== clientId) {
    fail('TRUST_COMMINGLING', `Engagement ${id} does not belong to trust client ${clientId}`);
  }
  return id;
}

/** Attach an engagement allocation without writing an explicit undefined field. */
export function withEngagement(tx: TrustTransaction, engagementId: string | null): TrustTransaction {
  return engagementId === null ? tx : { ...tx, engagementId };
}

/** Fail closed unless the target is a real client sub-ledger. */
export function assertClientTrustTarget(ledger: TimeBillingLedger, clientId: string): void {
  if (clientId === FIRM_TRUST_BUFFER_ID) {
    fail('TRUST_COMMINGLING', 'Firm IOLTA buffer is not a client trust sub-ledger');
  }
  if (!ledger.clients.some((c) => c.id === clientId)) {
    fail('NOT_FOUND', `Client not found: ${clientId}`);
  }
}
