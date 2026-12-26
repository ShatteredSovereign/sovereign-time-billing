/**
 * Evergreen retainer auto-replenishment: floor triggers, requests, and trust invoices.
 */
import { randomUUID } from 'node:crypto';
import {
  assertIsoDate,
  assertNonNegativeCents,
  assertPositiveCents,
  assertSafeId,
  fail,
} from '../core/index.ts';
import { assertSeatPermission, type SuiteContextState } from '../module-contract/index.ts';
import { pushPracticeInvoice } from './invoice-practice.ts';
import { appendAuditEvent } from './store.ts';
import {
  clientHasEngagementTrustAllocation,
  engagementHasTrustAllocation,
  getClientTrustBalanceCents,
  getEngagementTrustBalanceCents,
  recordTrustDeposit,
} from './trust.ts';
import type { Invoice, PaymentRecord, TimeBillingLedger } from './types.ts';
import type { EvergreenRetainer, ReplenishmentRequest } from './types-practice.ts';

/** Input for registering an evergreen retainer floor policy. */
export interface AddEvergreenRetainerInput {
  readonly id: string;
  readonly clientId: string;
  readonly engagementId: string;
  readonly floorCents: number;
  readonly replenishToCents: number;
}

function requireEngagementClient(ledger: TimeBillingLedger, engagementId: string, clientId: string): void {
  const engagement = ledger.engagements.find((e) => e.id === engagementId);
  if (engagement === undefined) fail('NOT_FOUND', `Engagement not found: ${engagementId}`);
  if (engagement.clientId !== clientId) {
    fail('INVALID_INPUT', `Engagement ${engagementId} does not belong to client ${clientId}`);
  }
}

/** Register an evergreen retainer that replenishes when trust drops below the floor. */
export function addEvergreenRetainer(ledger: TimeBillingLedger, input: AddEvergreenRetainerInput): EvergreenRetainer {
  const id = assertSafeId(input.id, 'evergreen id');
  if (ledger.evergreenRetainers.some((r) => r.id === id)) fail('STATE_CONFLICT', `Evergreen retainer already exists: ${id}`);
  const clientId = assertSafeId(input.clientId, 'client id');
  const engagementId = assertSafeId(input.engagementId, 'engagement id');
  requireEngagementClient(ledger, engagementId, clientId);
  const floorCents = assertNonNegativeCents(input.floorCents, 'floorCents');
  const replenishToCents = assertPositiveCents(input.replenishToCents, 'replenishToCents');
  if (replenishToCents <= floorCents) fail('INVALID_INPUT', 'replenishToCents must exceed floorCents');
  const rec: EvergreenRetainer = { id, clientId, engagementId, floorCents, replenishToCents, status: 'active' };
  ledger.evergreenRetainers.push(rec);
  appendAuditEvent(ledger, 'evergreen:add', null, id);
  return rec;
}

function hasOpenRequest(ledger: TimeBillingLedger, evergreenId: string): boolean {
  return ledger.replenishmentRequests.some((r) => r.evergreenId === evergreenId && (r.status === 'open' || r.status === 'invoiced'));
}

/** True when every client trust posting is untagged (no matter / engagement allocation). */
function clientTrustIsEntirelyUntagged(ledger: TimeBillingLedger, clientId: string): boolean {
  return !clientHasEngagementTrustAllocation(ledger, clientId);
}

function evergreenTrustBalanceCents(ledger: TimeBillingLedger, rec: EvergreenRetainer): number {
  if (clientTrustIsEntirelyUntagged(ledger, rec.clientId)) {
    return getClientTrustBalanceCents(ledger, rec.clientId);
  }
  return getEngagementTrustBalanceCents(ledger, rec.engagementId);
}

function maybeCreateRequest(ledger: TimeBillingLedger, rec: EvergreenRetainer, asOfDate: string): ReplenishmentRequest | null {
  if (rec.status !== 'active' || hasOpenRequest(ledger, rec.id)) return null;
  const trustBalanceCents = evergreenTrustBalanceCents(ledger, rec);
  if (trustBalanceCents >= rec.floorCents) return null;
  const requestedCents = rec.replenishToCents - trustBalanceCents;
  if (requestedCents <= 0) return null;
  const request: ReplenishmentRequest = {
    id: `rp-${randomUUID().slice(0, 8)}`, clientId: rec.clientId, engagementId: rec.engagementId,
    evergreenId: rec.id, date: asOfDate, trustBalanceCents, floorCents: rec.floorCents,
    requestedCents, invoiceId: null, status: 'open',
  };
  ledger.replenishmentRequests.push(request);
  return request;
}

/** Scan evergreen retainers and open replenishment requests when trust is below floor. */
export function scanEvergreenReplenishment(ledger: TimeBillingLedger, asOfDate: string): readonly ReplenishmentRequest[] {
  const asOf = assertIsoDate(asOfDate, 'asOfDate');
  const created: ReplenishmentRequest[] = [];
  for (const rec of ledger.evergreenRetainers) {
    const request = maybeCreateRequest(ledger, rec, asOf);
    if (request !== null) created.push(request);
  }
  if (created.length > 0) appendAuditEvent(ledger, 'evergreen:scan', null, asOf);
  return created;
}

function findRequest(ledger: TimeBillingLedger, requestId: string): { idx: number; request: ReplenishmentRequest } {
  const idx = ledger.replenishmentRequests.findIndex((r) => r.id === requestId);
  const request = idx >= 0 ? ledger.replenishmentRequests[idx] : undefined;
  if (request === undefined) fail('NOT_FOUND', `Replenishment request not found: ${requestId}`);
  return { idx, request };
}

/** Input for invoicing or fulfilling a replenishment request. */
export interface ReplenishmentActionInput {
  readonly requestId: string;
  readonly date: string;
  readonly dueDate?: string;
  readonly reference?: string;
}

/** Convert an open replenishment request into a trust-replenishment invoice notice. */
export function invoiceReplenishmentRequest(
  ledger: TimeBillingLedger,
  input: ReplenishmentActionInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): Invoice {
  assertSeatPermission(context, 'invoice:create');
  const { idx, request } = findRequest(ledger, input.requestId);
  if (request.status !== 'open') fail('STATE_CONFLICT', `Replenishment request ${input.requestId} is ${request.status}`);
  const invoice = pushPracticeInvoice(ledger, {
    clientId: request.clientId, engagementId: request.engagementId,
    issueDate: input.date, dueDate: input.dueDate ?? input.date,
    purpose: 'trust-replenishment', createdBySeatId: context.activeSeatId,
    lines: [{
      kind: 'replenishment', sourceId: request.id,
      description: `Trust replenishment to restore evergreen retainer ${request.evergreenId}`,
      amountCents: request.requestedCents,
    }],
  });
  ledger.replenishmentRequests[idx] = { ...request, invoiceId: invoice.id, status: 'invoiced' };
  appendAuditEvent(ledger, 'evergreen:invoice', context.activeSeatId, invoice.invoiceNumber);
  return invoice;
}

/** Fulfill a replenishment by recording the matching client trust deposit (IOLTA). */
export function fulfillReplenishmentRequest(
  ledger: TimeBillingLedger,
  input: ReplenishmentActionInput,
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
): ReplenishmentRequest {
  const { idx, request } = findRequest(ledger, input.requestId);
  if (request.status !== 'open' && request.status !== 'invoiced') {
    fail('STATE_CONFLICT', `Replenishment request ${input.requestId} is ${request.status}`);
  }
  const reference = input.reference ?? `RP-${request.id}`;
  const deposit = {
    clientId: request.clientId, date: input.date, amountCents: request.requestedCents, reference,
    memo: `Evergreen replenishment ${request.id}`,
  };
  const allocateToEngagement = engagementHasTrustAllocation(ledger, request.engagementId)
    || clientHasEngagementTrustAllocation(ledger, request.clientId);
  recordTrustDeposit(
    ledger,
    allocateToEngagement ? { ...deposit, engagementId: request.engagementId } : deposit,
    context,
  );
  const updated: ReplenishmentRequest = { ...request, status: 'fulfilled' };
  ledger.replenishmentRequests[idx] = updated;
  markReplenishmentInvoicePaid(ledger, request.invoiceId, input.date, reference);
  appendAuditEvent(ledger, 'evergreen:fulfill', context.activeSeatId, request.id);
  return updated;
}

function replenishmentPayment(inv: Invoice, date: string, reference: string): PaymentRecord {
  return {
    id: `pay-${randomUUID().slice(0, 8)}`, invoiceId: inv.id, clientId: inv.clientId,
    date, amountCents: inv.balanceCents, method: 'ach', reference,
  };
}

function markReplenishmentInvoicePaid(
  ledger: TimeBillingLedger,
  invoiceId: string | null,
  date: string,
  reference: string,
): void {
  if (invoiceId === null) return;
  const idx = ledger.invoices.findIndex((i) => i.id === invoiceId);
  const inv = idx >= 0 ? ledger.invoices[idx] : undefined;
  if (inv === undefined || inv.balanceCents <= 0) return;
  ledger.payments.push(replenishmentPayment(inv, date, reference));
  ledger.invoices[idx] = { ...inv, status: 'paid', paidCents: inv.balanceCents + inv.paidCents, balanceCents: 0 };
}
