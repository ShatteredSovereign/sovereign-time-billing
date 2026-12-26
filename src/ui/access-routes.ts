/**
 * HTTP API routes for actor-scoped staff views, elevation requests, and owner anomaly review.
 * Seat identity comes from the x-stb-seat-id header and is resolved against the persisted registry.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { TimeBillingError, parseJsonSafe } from '../core/index.ts';
import {
  approveAccessElevation,
  denyAccessElevation,
  detectAccessAnomalies,
  endAccessSession,
  listElevationRequests,
  loadLedger,
  queryScopedRealization,
  queryScopedStaff,
  queryScopedStaffMetrics,
  queryScopedTimeEntries,
  queryScopedWip,
  requestAccessElevation,
  resolveActor,
  requirePrivileged,
  saveLedger,
  type ScopedQuery,
  type TimeBillingLedger,
} from '../domain/index.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const MAX_BODY_BYTES = 16_384;
const JSON_TYPE = 'application/json; charset=utf-8';

/** Data contract or operation for writeJson. */
export function writeJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': JSON_TYPE,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function statusForError(err: TimeBillingError): number {
  if (err.code === 'ACCESS_DENIED' || err.code === 'RBAC_DENIED') return HTTP_FORBIDDEN;
  if (err.code === 'NOT_FOUND') return HTTP_NOT_FOUND;
  if (err.code === 'STATE_CONFLICT') return HTTP_CONFLICT;
  return HTTP_BAD_REQUEST;
}

function seatRef(req: IncomingMessage): { seatId: string; workstation?: string } {
  const seat = req.headers['x-stb-seat-id'];
  const ws = req.headers['x-stb-workstation'];
  const ref: { seatId: string; workstation?: string } = { seatId: typeof seat === 'string' ? seat : '' };
  if (typeof ws === 'string') ref.workstation = ws;
  return ref;
}

function scopedQuery(req: IncomingMessage, url: URL): ScopedQuery {
  return {
    ...seatRef(req),
    staffId: url.searchParams.get('staffId'),
    engagementId: url.searchParams.get('engagementId'),
    export: url.searchParams.get('mode') === 'export',
  };
}

type Reader = (ledger: TimeBillingLedger, req: IncomingMessage, url: URL) => unknown;

function anomalies(ledger: TimeBillingLedger, req: IncomingMessage): unknown {
  const actor = resolveActor(ledger, seatRef(req), 'access:anomalies');
  requirePrivileged(ledger, actor, 'access:anomalies');
  return detectAccessAnomalies(ledger);
}

const GET_ROUTES: ReadonlyMap<string, Reader> = new Map<string, Reader>([
  ['/api/access/time-entries', (l, req, url) => queryScopedTimeEntries(l, scopedQuery(req, url))],
  ['/api/access/staff', (l, req, url) => queryScopedStaff(l, scopedQuery(req, url))],
  ['/api/access/staff-metrics', (l, req, url) => queryScopedStaffMetrics(l, scopedQuery(req, url))],
  ['/api/access/wip', (l, req, url) => queryScopedWip(l, scopedQuery(req, url))],
  ['/api/access/realization', (l, req, url) => queryScopedRealization(l, scopedQuery(req, url))],
  ['/api/access/elevations', (l, req) => listElevationRequests(l, seatRef(req))],
  ['/api/access/anomalies', (l, req) => anomalies(l, req)],
]);

/** True when the request targets the access API namespace. */
export function isAccessApiPath(path: string): boolean {
  return path === '/api/access' || path.startsWith('/api/access/');
}

function runAndPersist(dataDir: string, res: ServerResponse, fn: (ledger: TimeBillingLedger) => unknown): void {
  const ledger = loadLedger(dataDir);
  try {
    const payload = fn(ledger);
    saveLedger(dataDir, ledger);
    writeJson(res, HTTP_OK, payload);
  } catch (err) {
    saveLedger(dataDir, ledger);
    if (err instanceof TimeBillingError) {
      writeJson(res, statusForError(err), { error: err.code, message: err.message });
      return;
    }
    throw err;
  }
}

/** Handle GET /api/access/* (persists view/denied audit events). */
export function handleAccessGet(req: IncomingMessage, res: ServerResponse, dataDir: string, url: URL): void {
  const reader = GET_ROUTES.get(url.pathname);
  if (reader === undefined) {
    writeJson(res, HTTP_NOT_FOUND, { error: 'Not found' });
    return;
  }
  runAndPersist(dataDir, res, (ledger) => reader(ledger, req, url));
}

function rejectOversized(req: IncomingMessage, rejectPromise: (err: Error) => void): void {
  req.pause();
  rejectPromise(new TimeBillingError('INVALID_INPUT', 'Request body too large'));
}

interface BodyState {
  readonly chunks: Buffer[];
  size: number;
}

function collectChunk(req: IncomingMessage, state: BodyState, chunk: Buffer, rejectPromise: (err: Error) => void): void {
  state.size += chunk.length;
  if (state.size > MAX_BODY_BYTES) {
    rejectOversized(req, rejectPromise);
    return;
  }
  state.chunks.push(chunk);
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolvePromise, rejectPromise) => {
    const state: BodyState = { chunks: [], size: 0 };
    req.on('data', (chunk: Buffer) => {
      collectChunk(req, state, chunk, rejectPromise);
    });
    req.on('end', () => { resolvePromise(Buffer.concat(state.chunks).toString('utf8')); });
    req.on('error', rejectPromise);
  });
}

function bodyObject(raw: string): Record<string, unknown> {
  if (raw.trim() === '') return {};
  const parsed = parseJsonSafe(raw);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TimeBillingError('INVALID_INPUT', 'Request body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function str(body: Record<string, unknown>, key: string): string {
  const v = body[key];
  return typeof v === 'string' ? v : '';
}

function optStr(body: Record<string, unknown>, key: string): string | null {
  const v = body[key];
  return typeof v === 'string' ? v : null;
}

const DECIDE_RE = /^\/api\/access\/elevations\/([^/]+)\/(approve|deny)$/;

function applyPost(ledger: TimeBillingLedger, req: IncomingMessage, path: string, body: Record<string, unknown>): unknown {
  const ref = seatRef(req);
  if (path === '/api/access/elevations') {
    return requestAccessElevation(ledger, {
      ...ref, id: str(body, 'id'), scope: str(body, 'scope'), reason: str(body, 'reason'),
      targetStaffId: optStr(body, 'targetStaffId'), engagementId: optStr(body, 'engagementId'),
    });
  }
  if (path === '/api/access/session-end') return { ended: endAccessSession(ledger, ref) };
  const m = DECIDE_RE.exec(path);
  if (m === null) throw new TimeBillingError('NOT_FOUND', 'Not found');
  const requestId = decodeURIComponent(m[1] ?? '');
  if (m[2] === 'approve') return approveAccessElevation(ledger, { ...ref, requestId, grant: str(body, 'grant') });
  return denyAccessElevation(ledger, { ...ref, requestId });
}

/** Handle POST /api/access/* elevation request, approve, deny, and session-end. */
export async function handleAccessPost(req: IncomingMessage, res: ServerResponse, dataDir: string, path: string): Promise<void> {
  let body: Record<string, unknown>;
  try {
    body = bodyObject(await readBody(req));
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid body';
    writeJson(res, HTTP_BAD_REQUEST, { error: 'INVALID_INPUT', message });
    return;
  }
  runAndPersist(dataDir, res, (ledger) => applyPost(ledger, req, path, body));
}
