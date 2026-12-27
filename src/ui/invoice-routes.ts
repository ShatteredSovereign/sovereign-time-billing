/**
 * Loopback invoice list, preview, and CSRF-protected generate-from-WIP routes.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { TimeBillingError, formatCents, parseJsonSafe } from '../core/index.ts';
import {
  batchGenerateInvoices,
  generateEngagementInvoice,
  loadLedger,
  renderInvoiceHtml,
  saveLedger,
  type Invoice,
  type TimeBillingLedger,
} from '../domain/index.ts';
import { invoiceDisplayStatus } from '../domain/invoice-html.ts';
import { createStandaloneContext } from '../module-contract/index.ts';
import { csrfFromRequest, csrfTokensMatch, isSameOriginRequest } from './csrf.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const MAX_INVOICE_BODY_BYTES = 16 * 1024;

/** Per-request invoice route context. */
export interface InvoiceRouteContext {
  readonly res: ServerResponse;
  readonly dataDir: string;
  readonly companyName: string;
  readonly csrfToken: string;
  readonly origin: string;
}

interface InvoiceGenerateBody {
  readonly engagementId?: string;
  readonly issueDate?: string;
  readonly dueDate?: string;
  readonly csrf?: string;
}

interface BodyCollector {
  readonly chunks: Buffer[];
  size: number;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'same-origin',
  });
  res.end(JSON.stringify(payload));
}

function takeChunk(collector: BodyCollector, req: IncomingMessage, chunk: Buffer, reject: (err: Error) => void): void {
  collector.size += chunk.length;
  if (collector.size <= MAX_INVOICE_BODY_BYTES) {
    collector.chunks.push(chunk);
    return;
  }
  req.resume();
  reject(new TimeBillingError('FS_SECURITY', 'Invoice payload exceeds max size'));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const collector: BodyCollector = { chunks: [], size: 0 };
    req.on('data', (chunk: Buffer) => { takeChunk(collector, req, chunk, reject); });
    req.on('end', () => { resolve(Buffer.concat(collector.chunks).toString('utf8')); });
    req.on('error', reject);
  });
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

function bodyOf(raw: string): InvoiceGenerateBody {
  const rec = recordOf(raw);
  if (rec === null) return {};
  const body: { -readonly [K in keyof InvoiceGenerateBody]?: string } = {};
  assignIfPresent(body, 'engagementId', asString(rec['engagementId']));
  assignIfPresent(body, 'issueDate', asString(rec['issueDate']));
  assignIfPresent(body, 'dueDate', asString(rec['dueDate']));
  assignIfPresent(body, 'csrf', asString(rec['csrf']));
  return body;
}

function invoiceTotalCents(invoice: Invoice): number {
  return invoice.totalCents ?? invoice.subtotalCents - (invoice.discountCents ?? 0);
}

function clientName(ledger: TimeBillingLedger, clientId: string): string {
  return ledger.clients.find((c) => c.id === clientId)?.name ?? clientId;
}

function listItem(ledger: TimeBillingLedger, invoice: Invoice): Record<string, string | number> {
  const totalCents = invoiceTotalCents(invoice);
  return {
    id: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    clientId: invoice.clientId,
    clientName: clientName(ledger, invoice.clientId),
    issueDate: invoice.issueDate,
    dueDate: invoice.dueDate,
    totalCents,
    total: formatCents(totalCents),
    status: invoice.status,
    displayStatus: invoiceDisplayStatus(invoice.status),
  };
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function httpStatusFor(err: TimeBillingError): number {
  if (err.code === 'NOT_FOUND') return HTTP_NOT_FOUND;
  if (err.code === 'STATE_CONFLICT') return HTTP_CONFLICT;
  if (err.code === 'RBAC_DENIED' || err.code === 'ACCESS_DENIED') return HTTP_FORBIDDEN;
  return HTTP_BAD_REQUEST;
}

/** GET `/api/invoices`: workspace invoice list for the local UI. */
export function handleInvoiceList(ctx: InvoiceRouteContext): void {
  const ledger = loadLedger(ctx.dataDir);
  sendJson(ctx.res, HTTP_OK, { invoices: ledger.invoices.map((inv) => listItem(ledger, inv)) });
}

/** GET `/api/invoice/:id/html`: print/PDF-ready invoice preview. */
export function handleInvoiceHtml(ctx: InvoiceRouteContext, invoiceId: string): string | null {
  const ledger = loadLedger(ctx.dataDir);
  const invoice = ledger.invoices.find((i) => i.id === invoiceId);
  const client = invoice !== undefined ? ledger.clients.find((c) => c.id === invoice.clientId) : undefined;
  if (invoice === undefined || client === undefined) return null;
  return renderInvoiceHtml(invoice, client, ctx.companyName, ledger);
}

function rejectCsrf(req: IncomingMessage, ctx: InvoiceRouteContext, body: InvoiceGenerateBody): string | null {
  if (!isSameOriginRequest(req, ctx.origin)) return 'Forbidden: cross-origin request blocked';
  if (!csrfTokensMatch(ctx.csrfToken, csrfFromRequest(req) ?? body.csrf)) return 'Forbidden: missing or invalid CSRF token';
  return null;
}

function nonempty(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : fallback;
}

function createFromBody(ledger: TimeBillingLedger, body: InvoiceGenerateBody): Invoice {
  const issueDate = nonempty(body.issueDate, todayIso());
  const dueDate = nonempty(body.dueDate, issueDate);
  const ctx = createStandaloneContext();
  const engagementId = nonempty(body.engagementId, '');
  if (engagementId.length > 0) {
    return generateEngagementInvoice(ledger, { engagementId, issueDate, dueDate }, ctx);
  }
  const created = batchGenerateInvoices(ledger, issueDate, dueDate, ctx);
  const first = created[0];
  if (first === undefined) throw new TimeBillingError('STATE_CONFLICT', 'No billable WIP items found');
  return first;
}

function createdPayload(ledger: TimeBillingLedger, invoice: Invoice): unknown {
  return { invoice: listItem(ledger, invoice), invoices: ledger.invoices.map((inv) => listItem(ledger, inv)) };
}

/** POST `/api/invoices`: generate invoice(s) from unbilled WIP. */
export async function handleInvoicePost(req: IncomingMessage, ctx: InvoiceRouteContext): Promise<void> {
  try {
    const body = bodyOf(await readBody(req));
    const denied = rejectCsrf(req, ctx, body);
    if (denied !== null) {
      sendJson(ctx.res, HTTP_FORBIDDEN, { error: denied });
      return;
    }
    const ledger = loadLedger(ctx.dataDir);
    const invoice = createFromBody(ledger, body);
    saveLedger(ctx.dataDir, ledger);
    sendJson(ctx.res, HTTP_OK, createdPayload(ledger, invoice));
  } catch (err) {
    if (err instanceof TimeBillingError) {
      sendJson(ctx.res, httpStatusFor(err), { error: err.message });
      return;
    }
    sendJson(ctx.res, HTTP_BAD_REQUEST, { error: 'Invoice request failed' });
  }
}
