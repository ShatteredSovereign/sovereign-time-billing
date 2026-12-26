/**
 * Effective-dated billing rate resolution hierarchy (evaluated as of entry localDate):
 * 1. Engagement + code override
 * 2. Client + code override
 * 3. Engagement-level override
 * 4. Client-level override
 * 5. Billing code default rate (resolves even if code was later soft-archived)
 * 6. Staff member standard rate
 * 7. Firm default rate
 */
import { assertIsoDate, fail } from '../core/index.ts';
import type { RateOverride, TimeBillingLedger } from './types.ts';

/** Query object for code-aware effective-dated billing rate lookup. */
export interface RateLookupQuery {
  readonly staffId: string;
  readonly engagementId: string;
  readonly asOfDate: string;
  readonly billingCodeId?: string | null;
}

function pickLatestOverride(candidates: readonly RateOverride[], asOfDate: string): RateOverride | null {
  let best: RateOverride | null = null;
  for (const ov of candidates) {
    if (ov.effectiveDate > asOfDate) continue;
    if (best === null || ov.effectiveDate >= best.effectiveDate) best = ov;
  }
  return best;
}

function matchesTier(ov: RateOverride, engId: string | null, clientId: string | null, codeId: string | null): boolean {
  if (ov.engagementId !== engId) return false;
  if (clientId !== null && ov.clientId !== clientId) return false;
  return (ov.billingCodeId ?? null) === codeId;
}

function filterTier(
  staffOvs: readonly RateOverride[],
  engId: string | null,
  clientId: string | null,
  codeId: string | null,
): readonly RateOverride[] {
  return staffOvs.filter((o) => matchesTier(o, engId, clientId, codeId));
}

function resolveOverrideTier(staffOvs: readonly RateOverride[], clientId: string, query: RateLookupQuery): number | null {
  const codeId = query.billingCodeId ?? null;
  const tiers: readonly (readonly RateOverride[])[] = [
    codeId !== null ? filterTier(staffOvs, query.engagementId, null, codeId) : [],
    codeId !== null ? filterTier(staffOvs, null, clientId, codeId) : [],
    filterTier(staffOvs, query.engagementId, null, null),
    filterTier(staffOvs, null, clientId, null),
  ];
  for (const tier of tiers) {
    const picked = pickLatestOverride(tier, query.asOfDate);
    if (picked !== null) return picked.rateCentsPerHour;
  }
  return null;
}

function lookupCodeDefaultRate(ledger: TimeBillingLedger, codeId: string | null): number | null {
  if (codeId === null) return null;
  const code = ledger.billingCodes.find((c) => c.id === codeId);
  return code?.defaultRateCentsPerHour ?? null;
}

/** Resolve effective hourly billing rate (integer cents) with full code + effective-date precedence. */
export function resolveRateForWork(ledger: TimeBillingLedger, query: RateLookupQuery): number {
  assertIsoDate(query.asOfDate, 'asOfDate');
  const staff = ledger.staff.find((s) => s.id === query.staffId);
  if (staff === undefined) fail('NOT_FOUND', `Staff member not found: ${query.staffId}`);
  const engagement = ledger.engagements.find((e) => e.id === query.engagementId);
  if (engagement === undefined) fail('NOT_FOUND', `Engagement not found: ${query.engagementId}`);
  const staffOvs = ledger.rateOverrides.filter((o) => o.staffId === query.staffId);
  const ovRate = resolveOverrideTier(staffOvs, engagement.clientId, query);
  if (ovRate !== null) return ovRate;
  const codeRate = lookupCodeDefaultRate(ledger, query.billingCodeId ?? null);
  if (codeRate !== null) return codeRate;
  return staff.standardRateCents > 0 ? staff.standardRateCents : ledger.settings.firmDefaultRateCents;
}

/** Resolve the effective hourly billing rate (in integer cents) for a staff + engagement + date. */
export function resolveBillingRateCents(
  ledger: TimeBillingLedger,
  staffId: string,
  engagementId: string,
  asOfDate: string,
): number {
  return resolveRateForWork(ledger, { staffId, engagementId, asOfDate });
}
