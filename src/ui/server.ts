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
import { handleAccessGet, handleAccessPost, isAccessApiPath, writeJson } from './access-routes.ts';
import { maskedFirmProfile, resolveUiCompanyName } from '../support/entity-profile-apply.ts';
import { assertLoopbackHost, loopbackUiUrl } from './loopback-host.ts';

/** Data contract for TimeBillingServerOptions. */
export interface TimeBillingServerOptions {
  readonly dataDir: string;
  readonly companyName?: string;
  readonly port?: number;
  readonly host?: string;
}

const HTTP_OK = 200;
const HTTP_NOT_FOUND = 404;
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_FORBIDDEN = 403;
const HTTP_INTERNAL = 500;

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
  ['/api/entity-profile', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', JSON.stringify(maskedFirmProfile(loadLedger(ctx.dataDir)))); }],
]);

const SENSITIVE_LEGACY_ROUTES: ReadonlySet<string> = new Set([
  '/api/summary', '/api/review-queue', '/api/gl-export', '/api/entity-profile', '/', '/time-billing',
]);

/**
 * Once any access seat is registered, legacy unscoped views (which expose firm-wide staff metrics)
 * require a privileged seat header; otherwise they fail closed with 403.
 */
function legacyRouteBlocked(req: IncomingMessage, res: ServerResponse, dataDir: string): boolean {
  const ledger = loadLedger(dataDir);
  if (ledger.accessSeats.length === 0) return false;
  const seat = req.headers['x-stb-seat-id'];
  const found = typeof seat === 'string' ? ledger.accessSeats.find((s) => s.seatId === seat && s.active) : undefined;
  if (found !== undefined && (found.role === 'owner' || found.role === 'partner' || found.role === 'payroll_admin')) return false;
  writeJson(res, HTTP_FORBIDDEN, { error: 'ACCESS_DENIED', message: 'Firm-wide views require a privileged seat; use /api/access/*' });
  return true;
}

function routeAccessNamespace(req: IncomingMessage, res: ServerResponse, dataDir: string, url: URL): boolean {
  if (isAccessApiPath(url.pathname)) {
    handleAccessGet(req, res, dataDir, url);
    return true;
  }
  return SENSITIVE_LEGACY_ROUTES.has(url.pathname) && legacyRouteBlocked(req, res, dataDir);
}

function handleGet(req: IncomingMessage, res: ServerResponse, dataDir: string, companyName: string): void {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const path = url.pathname;
  const ctx: RouteCtx = {
    res,
    dataDir,
    companyName,
    asOf: url.searchParams.get('asOf') ?? new Date().toISOString().slice(0, 10),
  };
  if (routeAccessNamespace(req, res, dataDir, url)) return;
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

function dispatchAccessPost(req: IncomingMessage, res: ServerResponse, dataDir: string, path: string): void {
  handleAccessPost(req, res, dataDir, path).catch(() => {
    writeJson(res, HTTP_INTERNAL, { error: 'INTERNAL', message: 'Access request failed' });
  });
}

function dispatchRequest(req: IncomingMessage, res: ServerResponse, dataDir: string, companyName: string): void {
  const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  if (req.method === 'POST' && isAccessApiPath(path)) {
    dispatchAccessPost(req, res, dataDir, path);
    return;
  }
  if (req.method !== 'GET') {
    writeResponse(res, HTTP_METHOD_NOT_ALLOWED, 'application/json; charset=utf-8', JSON.stringify({ error: 'Method not allowed' }));
    return;
  }
  handleGet(req, res, dataDir, companyName);
}

/** Create a standalone local HTTP server bound strictly to a loopback host. */
export function createTimeBillingServer(options: TimeBillingServerOptions): Server {
  const companyName = resolveUiCompanyName(options.dataDir, options.companyName);
  return createServer((req, res) => {
    dispatchRequest(req, res, options.dataDir, companyName);
  });
}

function boundPort(server: Server, requestedPort: number): number {
  const addr = server.address();
  if (typeof addr === 'object' && addr !== null) return addr.port;
  return requestedPort;
}

function listenOnHost(
  server: Server,
  host: string,
  requestedPort: number,
): Promise<{ readonly server: Server; readonly url: string; readonly port: number; readonly host: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(requestedPort, host, () => {
      const port = boundPort(server, requestedPort);
      resolvePromise({ server, url: loopbackUiUrl(host, port), port, host });
    });
  });
}

/** Start the local server on a loopback host and return its bound URL and Server handle. */
export async function startTimeBillingServer(
  options: TimeBillingServerOptions,
): Promise<{ readonly server: Server; readonly url: string; readonly port: number; readonly host: string }> {
  const host = assertLoopbackHost(options.host ?? '127.0.0.1');
  return listenOnHost(createTimeBillingServer(options), host, options.port ?? 0);
}
