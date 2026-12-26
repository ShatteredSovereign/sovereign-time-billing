/**
 * Standalone local HTTP server bound strictly to 127.0.0.1 (zero telemetry, zero external calls).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import {
  buildReviewQueueSummary,
  computeArAging,
  getBusinessPreset,
  computeStaffMetrics,
  generateGlJournalEntries,
  getTotalTrustLiabilityCents,
  loadLedger,
  renderInvoiceHtml,
  verifyAuditChain,
  verifyTrustInvariants,
  type TimeBillingLedger,
} from '../domain/index.ts';
import { TIME_BILLING_MANIFEST } from '../module-contract/index.ts';
import { renderDashboardHtml } from './render.ts';

/** Data contract for TimeBillingServerOptions. */
export interface TimeBillingServerOptions {
  readonly dataDir: string;
  readonly companyName?: string;
  readonly port?: number;
}

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_METHOD_NOT_ALLOWED = 405;

interface RouteCtx {
  readonly res: ServerResponse;
  readonly dataDir: string;
  readonly companyName: string;
  readonly asOf: string;
}

function writeResponse(res: ServerResponse, status: number, contentType: string, body: string): void {
  res.writeHead(status, {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function buildSummaryJson(ledger: TimeBillingLedger, asOf: string): string {
  return JSON.stringify({
    manifest: TIME_BILLING_MANIFEST,
    clients: ledger.clients.length,
    engagements: ledger.engagements.length,
    invoices: ledger.invoices.length,
    totalTrustLiabilityCents: getTotalTrustLiabilityCents(ledger),
    trustInvariants: verifyTrustInvariants(ledger),
    auditChainValid: verifyAuditChain(ledger),
    staffMetrics: computeStaffMetrics(ledger),
    arAging: computeArAging(ledger, asOf),
    preset: getBusinessPreset(ledger.settings.preset),
    reviewQueue: buildReviewQueueSummary(ledger),
  });
}

function serveInvoiceHtml(ctx: RouteCtx, invId: string): void {
  const ledger = loadLedger(ctx.dataDir);
  const inv = ledger.invoices.find((i) => i.id === invId);
  const client = inv !== undefined ? ledger.clients.find((c) => c.id === inv.clientId) : undefined;
  if (inv === undefined || client === undefined) {
    writeResponse(ctx.res, HTTP_NOT_FOUND, 'application/json; charset=utf-8', JSON.stringify({ error: 'Invoice not found' }));
    return;
  }
  writeResponse(ctx.res, HTTP_OK, 'text/html; charset=utf-8', renderInvoiceHtml(inv, client, ctx.companyName));
}

const STATIC_ROUTES: ReadonlyMap<string, (ctx: RouteCtx) => void> = new Map([
  ['/api/manifest', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', JSON.stringify(TIME_BILLING_MANIFEST)); }],
  ['/', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'text/html; charset=utf-8', renderDashboardHtml(loadLedger(ctx.dataDir), ctx.asOf, ctx.companyName)); }],
  ['/time-billing', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'text/html; charset=utf-8', renderDashboardHtml(loadLedger(ctx.dataDir), ctx.asOf, ctx.companyName)); }],
  ['/api/summary', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', buildSummaryJson(loadLedger(ctx.dataDir), ctx.asOf)); }],
  ['/api/gl-export', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', JSON.stringify(generateGlJournalEntries(loadLedger(ctx.dataDir)))); }],
  ['/api/review-queue', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', JSON.stringify(buildReviewQueueSummary(loadLedger(ctx.dataDir)))); }],
  ['/api/codes', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', JSON.stringify(loadLedger(ctx.dataDir).billingCodes)); }],
]);

function handleGet(req: IncomingMessage, res: ServerResponse, dataDir: string, companyName: string): void {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const path = url.pathname;
  const ctx: RouteCtx = {
    res,
    dataDir,
    companyName,
    asOf: url.searchParams.get('asOf') ?? new Date().toISOString().slice(0, 10),
  };
  const handler = STATIC_ROUTES.get(path);
  if (handler !== undefined) {
    handler(ctx);
    return;
  }
  if (path.startsWith('/api/invoice/') && path.endsWith('/html')) {
    serveInvoiceHtml(ctx, path.slice('/api/invoice/'.length, -'/html'.length));
    return;
  }
  writeResponse(res, HTTP_NOT_FOUND, 'application/json; charset=utf-8', JSON.stringify({ error: 'Not found' }));
}

/** Create a standalone local HTTP server bound strictly to 127.0.0.1. */
export function createTimeBillingServer(options: TimeBillingServerOptions): Server {
  const companyName = options.companyName ?? 'Standalone Practice';
  return createServer((req, res) => {
    if (req.method !== 'GET') {
      writeResponse(res, HTTP_METHOD_NOT_ALLOWED, 'application/json; charset=utf-8', JSON.stringify({ error: 'Method not allowed' }));
      return;
    }
    handleGet(req, res, options.dataDir, companyName);
  });
}

/** Start the local server on 127.0.0.1 and return its bound URL and Server handle. */
export function startTimeBillingServer(
  options: TimeBillingServerOptions,
): Promise<{ readonly server: Server; readonly url: string; readonly port: number }> {
  const server = createTimeBillingServer(options);
  const requestedPort = options.port ?? 0;
  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(requestedPort, '127.0.0.1', () => {
      const addr = server.address();
      const boundPort = typeof addr === 'object' && addr !== null ? addr.port : requestedPort;
      resolvePromise({ server, url: `http://127.0.0.1:${boundPort}`, port: boundPort });
    });
  });
}
