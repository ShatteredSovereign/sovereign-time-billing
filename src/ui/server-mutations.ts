/**
 * POST dispatch for license, invoice, and practice mutations on the loopback UI.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadLedger } from '../domain/index.ts';
import { writeJson } from './access-routes.ts';
import { handleInvoicePost, type InvoiceRouteContext } from './invoice-routes.ts';
import { handleLicenseDelete, handleLicensePost, type LicenseRouteContext } from './license-routes.ts';
import { handlePracticePost } from './practice-routes.ts';
import { privilegedRole, seatFromRequest } from './seat-cookie.ts';

/** License and mutation fields shared with the loopback server. */
export interface MutationState {
  readonly dataDir: string;
  readonly companyName: string;
  readonly csrfToken: string;
  readonly licensePublicKey: string | null;
  readonly origin: string;
}

const HTTP_FORBIDDEN = 403;
const STAFF_WRITE_ROLES: ReadonlySet<string> = new Set(['staff', 'bookkeeper', 'preparer']);

function licenseCtx(state: MutationState): LicenseRouteContext {
  return {
    csrfToken: state.csrfToken,
    origin: state.origin,
    licensePublicKey: state.licensePublicKey,
    dataDir: state.dataDir,
  };
}

/** Handle license POST/DELETE; return true when the path matched. */
export function dispatchLicenseMutation(req: IncomingMessage, res: ServerResponse, state: MutationState, path: string): boolean {
  if (path !== '/api/license') return false;
  if (req.method === 'POST') {
    void handleLicensePost(req, res, licenseCtx(state));
    return true;
  }
  if (req.method !== 'DELETE') return false;
  void handleLicenseDelete(req, res, licenseCtx(state));
  return true;
}

/** Handle invoice generate POST after the caller has already passed the seat gate. */
export function dispatchInvoicePost(req: IncomingMessage, res: ServerResponse, state: MutationState): void {
  const ctx: InvoiceRouteContext = {
    res, dataDir: state.dataDir, companyName: state.companyName, csrfToken: state.csrfToken, origin: state.origin,
  };
  void handleInvoicePost(req, ctx);
}

function staffMayWrite(role: string): boolean {
  return privilegedRole(role) || STAFF_WRITE_ROLES.has(role);
}

function practicePostBlocked(req: IncomingMessage, res: ServerResponse, dataDir: string): boolean {
  const ledger = loadLedger(dataDir);
  if (ledger.accessSeats.length === 0) return false;
  const seat = seatFromRequest(req, ledger);
  if (seat !== undefined && staffMayWrite(seat.role)) return false;
  writeJson(res, HTTP_FORBIDDEN, { error: 'ACCESS_DENIED', message: 'Choose a sign-in seat before saving changes' });
  return true;
}

function practiceContext(req: IncomingMessage, res: ServerResponse, state: MutationState): import('./practice-http.ts').PracticeRouteContext {
  const ledger = loadLedger(state.dataDir);
  const seat = seatFromRequest(req, ledger);
  if (seat !== undefined && !privilegedRole(seat.role)) {
    return { res, dataDir: state.dataDir, csrfToken: state.csrfToken, origin: state.origin, staffOnly: true, staffId: seat.staffId };
  }
  return { res, dataDir: state.dataDir, csrfToken: state.csrfToken, origin: state.origin };
}

/** Handle practice POST for owner or staff seats. */
export function dispatchPracticePost(req: IncomingMessage, res: ServerResponse, state: MutationState, path: string): boolean {
  if (req.method !== 'POST' || path !== '/api/practice') return false;
  if (practicePostBlocked(req, res, state.dataDir)) return true;
  void handlePracticePost(req, practiceContext(req, res, state));
  return true;
}
