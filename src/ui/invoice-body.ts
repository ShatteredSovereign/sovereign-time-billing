/**
 * Parse invoice generate bodies and optional client discounts.
 */
import { TimeBillingError, parseJsonSafe, parseMoneyToCents } from '../core/index.ts';
import type { InvoiceDiscount, InvoiceDiscountReason } from '../domain/index.ts';

const DISCOUNT_REASONS: ReadonlySet<string> = new Set(['nonprofit', 'legacy_client', 'courtesy', 'bundle', 'custom']);
const BODY_KEYS = ['engagementId', 'issueDate', 'dueDate', 'csrf', 'discountKind', 'discountValue', 'discountReason', 'discountMemo'] as const;

/** Parsed invoice generate request. */
export interface InvoiceGenerateBody {
  readonly engagementId?: string;
  readonly issueDate?: string;
  readonly dueDate?: string;
  readonly csrf?: string;
  readonly discountKind?: string;
  readonly discountValue?: string;
  readonly discountReason?: string;
  readonly discountMemo?: string;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function recordOf(raw: string): Record<string, unknown> | null {
  if (raw.trim() === '') return null;
  const parsed: unknown = parseJsonSafe(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

function assignIfPresent(target: { -readonly [K in keyof InvoiceGenerateBody]?: string }, key: keyof InvoiceGenerateBody, value: string | undefined): void {
  if (value !== undefined) target[key] = value;
}

/** Parse a JSON invoice generate body. */
export function invoiceBodyOf(raw: string): InvoiceGenerateBody {
  const rec = recordOf(raw);
  if (rec === null) return {};
  const body: { -readonly [K in keyof InvoiceGenerateBody]?: string } = {};
  for (const key of BODY_KEYS) assignIfPresent(body, key, asString(rec[key]));
  return body;
}

function nonempty(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function percentDiscount(raw: string, reason: InvoiceDiscountReason, memo: string): InvoiceDiscount {
  const value = Number(raw);
  return memo === '' ? { kind: 'percent', value, reason } : { kind: 'percent', value, reason, memo };
}

function flatDiscount(raw: string, reason: InvoiceDiscountReason, memo: string): InvoiceDiscount {
  const value = parseMoneyToCents(raw);
  return memo === '' ? { kind: 'flat_cents', value, reason } : { kind: 'flat_cents', value, reason, memo };
}

/** Build an optional client discount from the generate form. */
export function discountFromBody(body: InvoiceGenerateBody): InvoiceDiscount | undefined {
  const kind = nonempty(body.discountKind, '');
  const raw = nonempty(body.discountValue, '');
  if (kind === '' || raw === '') return undefined;
  const reasonRaw = nonempty(body.discountReason, 'courtesy');
  if (!DISCOUNT_REASONS.has(reasonRaw)) throw new TimeBillingError('INVALID_INPUT', 'Choose a discount reason');
  const reason = reasonRaw as InvoiceDiscountReason;
  const memo = nonempty(body.discountMemo, '');
  if (kind === 'percent') return percentDiscount(raw, reason, memo);
  if (kind !== 'flat') throw new TimeBillingError('INVALID_INPUT', 'Choose a percent or dollar discount');
  return flatDiscount(raw, reason, memo);
}
