/**
 * Loopback HTTP route dispatch for the standalone Time & Billing dashboard.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  buildReviewQueueSummary,
  computeArAging,
  getBusinessPreset,
  computeStaffMetrics,
  generateGlJournalEntries,
  getTotalTrustLiabilityCents,
  loadLedger,
  verifyAuditChain,
  verifyTrustInvariants,
  type TimeBillingLedger,
} from '../domain/index.ts';
import { TIME_BILLING_MANIFEST } from '../module-contract/index.ts';
import { maskedFirmProfile } from '../support/entity-profile-apply.ts';
import { handleAccessGet, handleAccessPost, isAccessApiPath, writeJson } from './access-routes.ts';
import { handleInvoiceHtml, handleInvoiceList, type InvoiceRouteContext } from './invoice-routes.ts';
import { handleLicenseGet, type LicenseRouteContext } from './license-routes.ts';
import { renderDashboardForRequest } from './dashboard-access.ts';
import { seatFromRequest } from './seat-cookie.ts';
import { dispatchInvoicePost, dispatchLicenseMutation, dispatchPracticePost } from './server-mutations.ts';
import { resolveUiCompanyName } from '../support/entity-profile-apply.ts';

const HTTP_OK = 200;
const HTTP_NO_CONTENT = 204;
const HTTP_NOT_FOUND = 404;
const HTTP_METHOD_NOT_ALLOWED = 405;
const HTTP_FORBIDDEN = 403;
const HTTP_INTERNAL = 500;

/** Mutable per-server license and dashboard state. */
export interface ServerState {
  readonly dataDir: string;
  readonly companyName: string;
  readonly csrfToken: string;
  readonly licensePublicKey: string | null;
  origin: string;
}

interface RouteCtx {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly dataDir: string;
  readonly companyName: string;
  readonly asOf: string;
  readonly state: ServerState;
}

function writeResponse(res: ServerResponse, status: number, contentType: string, body: string): void {
  res.writeHead(status, {
    'Content-Type': contentType,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'same-origin',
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

function invoiceCtx(ctx: RouteCtx): InvoiceRouteContext {
  return {
    res: ctx.res,
    dataDir: ctx.dataDir,
    companyName: ctx.companyName,
    csrfToken: ctx.state.csrfToken,
    origin: ctx.state.origin,
  };
}

function serveInvoiceHtml(ctx: RouteCtx, invId: string): void {
  const html = handleInvoiceHtml(invoiceCtx(ctx), invId);
  if (html === null) {
    writeResponse(ctx.res, HTTP_NOT_FOUND, 'application/json; charset=utf-8', JSON.stringify({ error: 'Invoice not found' }));
    return;
  }
  writeResponse(ctx.res, HTTP_OK, 'text/html; charset=utf-8', html);
}

function licenseCtx(state: ServerState): LicenseRouteContext {
  return {
    csrfToken: state.csrfToken,
    origin: state.origin,
    licensePublicKey: state.licensePublicKey,
    dataDir: state.dataDir,
  };
}

function renderDashboard(ctx: RouteCtx, req: IncomingMessage): void {
  renderDashboardForRequest({
    req, res: ctx.res, dataDir: ctx.dataDir, asOf: ctx.asOf, csrf: ctx.state.csrfToken, licensePublicKey: ctx.state.licensePublicKey, companyName: ctx.state.companyName,
  });
}

const STATIC_ROUTES: ReadonlyMap<string, (ctx: RouteCtx) => void> = new Map([
  ['/favicon.ico', (ctx) => { writeResponse(ctx.res, HTTP_NO_CONTENT, 'image/x-icon', ''); }],
  ['/api/manifest', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', JSON.stringify(TIME_BILLING_MANIFEST)); }],
  ['/', (ctx) => { renderDashboard(ctx, ctx.req); }],
  ['/time-billing', (ctx) => { renderDashboard(ctx, ctx.req); }],
  ['/api/summary', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', buildSummaryJson(loadLedger(ctx.dataDir), ctx.asOf)); }],
  ['/api/gl-export', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', JSON.stringify(generateGlJournalEntries(loadLedger(ctx.dataDir)))); }],
  ['/api/review-queue', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', JSON.stringify(buildReviewQueueSummary(loadLedger(ctx.dataDir)))); }],
  ['/api/codes', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', JSON.stringify(loadLedger(ctx.dataDir).billingCodes)); }],
  ['/api/entity-profile', (ctx) => { writeResponse(ctx.res, HTTP_OK, 'application/json; charset=utf-8', JSON.stringify(maskedFirmProfile(loadLedger(ctx.dataDir)))); }],
  ['/api/invoices', (ctx) => { handleInvoiceList(invoiceCtx(ctx)); }],
]);

const SENSITIVE_LEGACY_ROUTES: ReadonlySet<string> = new Set([
  '/api/summary', '/api/review-queue', '/api/gl-export', '/api/entity-profile', '/api/invoices', '/', '/time-billing',
]);

function isInvoiceHtmlPath(path: string): boolean {
  return path.startsWith('/api/invoice/') && path.endsWith('/html');
}

function isDashboardPath(path: string): boolean {
  return path === '/' || path === '/time-billing';
}

/**
 * Once any access seat is registered, legacy unscoped views (which expose firm-wide staff metrics)
 * require a privileged seat header; otherwise they fail closed with 403.
 */
function legacyRouteBlocked(req: IncomingMessage, res: ServerResponse, dataDir: string): boolean {
  const ledger = loadLedger(dataDir);
  if (ledger.accessSeats.length === 0) return false;
  const found = seatFromRequest(req, ledger);
  if (found !== undefined && (found.role === 'owner' || found.role === 'partner' || found.role === 'payroll_admin')) return false;
  writeJson(res, HTTP_FORBIDDEN, { error: 'ACCESS_DENIED', message: 'Firm-wide views require a privileged seat; use /api/access/*' });
  return true;
}

function routeAccessNamespace(req: IncomingMessage, res: ServerResponse, dataDir: string, url: URL): boolean {
  if (isAccessApiPath(url.pathname)) {
    handleAccessGet(req, res, dataDir, url);
    return true;
  }
  const sensitive = SENSITIVE_LEGACY_ROUTES.has(url.pathname) || isInvoiceHtmlPath(url.pathname);
  return sensitive && legacyRouteBlocked(req, res, dataDir);
}

function handleGet(req: IncomingMessage, res: ServerResponse, state: ServerState): void {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const ctx: RouteCtx = {
    req,
    res,
    dataDir: state.dataDir,
    companyName: resolveUiCompanyName(state.dataDir, undefined),
    asOf: url.searchParams.get('asOf') ?? new Date().toISOString().slice(0, 10),
    state,
  };
  if (isDashboardPath(url.pathname)) {
    renderDashboard(ctx, req);
    return;
  }
  if (routeAccessNamespace(req, res, state.dataDir, url)) return;
  if (url.pathname === '/api/license') {
    handleLicenseGet(res, licenseCtx(state));
    return;
  }
  const handler = STATIC_ROUTES.get(url.pathname);
  if (handler !== undefined) {
    handler(ctx);
    return;
  }
  if (isInvoiceHtmlPath(url.pathname)) {
    serveInvoiceHtml(ctx, url.pathname.slice('/api/invoice/'.length, -'/html'.length));
    return;
  }
  writeResponse(res, HTTP_NOT_FOUND, 'application/json; charset=utf-8', JSON.stringify({ error: 'Not found' }));
}

function dispatchAccessPost(req: IncomingMessage, res: ServerResponse, dataDir: string, path: string): void {
  handleAccessPost(req, res, dataDir, path).catch(() => {
    writeJson(res, HTTP_INTERNAL, { error: 'INTERNAL', message: 'Access request failed' });
  });
}

function dispatchPost(req: IncomingMessage, res: ServerResponse, state: ServerState, path: string): boolean {
  if (req.method === 'POST' && isAccessApiPath(path)) {
    dispatchAccessPost(req, res, state.dataDir, path);
    return true;
  }
  if (dispatchLicenseMutation(req, res, state, path)) return true;
  if (req.method === 'POST' && path === '/api/invoices') {
    if (!legacyRouteBlocked(req, res, state.dataDir)) dispatchInvoicePost(req, res, state);
    return true;
  }
  return dispatchPracticePost(req, res, state, path);
}

/** Dispatch one loopback HTTP request against the bound server state. */
export function dispatchRequest(req: IncomingMessage, res: ServerResponse, state: ServerState): void {
  const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  if (dispatchPost(req, res, state, path)) return;
  if (req.method !== 'GET') {
    writeResponse(res, HTTP_METHOD_NOT_ALLOWED, 'application/json; charset=utf-8', JSON.stringify({ error: 'Method not allowed' }));
    return;
  }
  handleGet(req, res, state);
}
