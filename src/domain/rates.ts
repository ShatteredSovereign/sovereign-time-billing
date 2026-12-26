/**
 * Staff billing rate resolution hierarchy:
 * 1. Engagement-level override (latest effectiveDate <= entryDate)
 * 2. Client-level override (latest effectiveDate <= entryDate)
 * 3. Staff member standard billing rate
 */
import { assertIsoDate, fail } from '../core/index.ts';
import type { RateOverride, TimeBillingLedger } from './types.ts';

function pickLatestOverride(
  candidates: readonly RateOverride[],
  asOfDate: string,
): RateOverride | null {
  let best: RateOverride | null = null;
  for (const ov of candidates) {
    if (ov.effectiveDate > asOfDate) continue;
    if (best === null || ov.effectiveDate >= best.effectiveDate) {
      best = ov;
    }
  }
  return best;
}

/** Resolve the effective hourly billing rate (in integer cents) for a staff + engagement + date. */
export function resolveBillingRateCents(
  ledger: TimeBillingLedger,
  staffId: string,
  engagementId: string,
  asOfDate: string,
): number {
  assertIsoDate(asOfDate, 'asOfDate');
  const staff = ledger.staff.find((s) => s.id === staffId);
  if (staff === undefined) {
    fail('NOT_FOUND', `Staff member not found: ${staffId}`);
  }
  const engagement = ledger.engagements.find((e) => e.id === engagementId);
  if (engagement === undefined) {
    fail('NOT_FOUND', `Engagement not found: ${engagementId}`);
  }

  const engOverrides = ledger.rateOverrides.filter(
    (o) => o.staffId === staffId && o.engagementId === engagementId,
  );
  const engPick = pickLatestOverride(engOverrides, asOfDate);
  if (engPick !== null) return engPick.rateCentsPerHour;

  const clientOverrides = ledger.rateOverrides.filter(
    (o) => o.staffId === staffId && o.engagementId === null && o.clientId === engagement.clientId,
  );
  const clientPick = pickLatestOverride(clientOverrides, asOfDate);
  if (clientPick !== null) return clientPick.rateCentsPerHour;

  return staff.standardRateCents;
}
