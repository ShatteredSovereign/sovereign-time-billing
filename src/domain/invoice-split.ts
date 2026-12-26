/**
 * Deterministic split-percentage invoice allocation using largest-remainder pennies.
 * All amounts are integer cents; allocated shares always sum to the invoice total.
 */
import { assertNonNegativeCents, assertPositiveCents, assertSafeId, fail, sumCents } from '../core/index.ts';

const BPS_SCALE = 10_000;

/** One split recipient and its share in basis points (10000 = 100%). */
export interface InvoiceSplitShare {
  readonly id: string;
  readonly percentBps: number;
}

/** Allocated integer-cent amount for one split recipient. */
export interface InvoiceSplitAllocation {
  readonly id: string;
  readonly amountCents: number;
}

interface RemainderRow {
  readonly index: number;
  readonly floorCents: number;
  readonly remainder: number;
}

function assertSplitShares(shares: readonly InvoiceSplitShare[]): void {
  if (shares.length === 0) fail('INVALID_INPUT', 'Split allocation requires at least one share');
  const seen = new Set<string>();
  for (const share of shares) {
    const id = assertSafeId(share.id, 'split share id');
    if (seen.has(id)) fail('INVALID_INPUT', `Duplicate split share id: ${id}`);
    seen.add(id);
    assertPositiveCents(share.percentBps, 'percentBps');
  }
  if (sumCents(shares.map((s) => s.percentBps)) !== BPS_SCALE) {
    fail('INVALID_INPUT', 'Split percentBps values must sum to 10000');
  }
}

function remainderRows(totalCents: number, shares: readonly InvoiceSplitShare[]): RemainderRow[] {
  return shares.map((share, index) => {
    const product = totalCents * share.percentBps;
    return { index, floorCents: Math.floor(product / BPS_SCALE), remainder: product % BPS_SCALE };
  });
}

function compareRemainder(a: RemainderRow, b: RemainderRow): number {
  if (b.remainder !== a.remainder) return b.remainder - a.remainder;
  return a.index - b.index;
}

/**
 * Allocate `totalCents` across split percentages with largest-remainder penny assignment.
 * Example: 33.33% / 33.33% / 33.34% of 100 cents yields 33 / 33 / 34.
 */
export function allocateInvoiceSplitCents(
  totalCents: number,
  shares: readonly InvoiceSplitShare[],
): readonly InvoiceSplitAllocation[] {
  const total = assertNonNegativeCents(totalCents, 'totalCents');
  assertSplitShares(shares);
  const rows = remainderRows(total, shares);
  const allocated = rows.map((r) => r.floorCents);
  let leftover = total - sumCents(allocated);
  const order = rows.slice().sort(compareRemainder);
  for (const row of order) {
    if (leftover <= 0) break;
    allocated[row.index] = (allocated[row.index] ?? 0) + 1;
    leftover -= 1;
  }
  return shares.map((share, index) => ({ id: share.id, amountCents: allocated[index] ?? 0 }));
}
