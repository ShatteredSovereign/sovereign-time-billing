/**
 * Dashboard access once sign-in seats exist: picker, staff view, or owner dashboard.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { loadLedger } from '../domain/index.ts';
import { resolveUiCompanyName } from '../support/entity-profile-apply.ts';
import { getActiveLicenseStatus } from '../support/license-store.ts';
import { renderDashboardHtml } from './render.ts';
import { renderSeatPickerHtml, renderStaffDashboardHtml } from './practice-staff-view.ts';
import { privilegedRole, seatFromRequest } from './seat-cookie.ts';

const HTTP_OK = 200;

function writeHtml(res: ServerResponse, html: string): void {
  res.writeHead(HTTP_OK, {
    'Content-Type': 'text/html; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'same-origin',
  });
  res.end(html);
}

/** Inputs for rendering the dashboard for one request. */
export interface DashboardRenderInput {
  readonly req: IncomingMessage;
  readonly res: ServerResponse;
  readonly dataDir: string;
  readonly asOf: string;
  readonly csrf: string;
  readonly licensePublicKey: string | null;
  readonly companyName: string;
}

/** Render the owner dashboard, staff view, or seat picker for this request. */
export function renderDashboardForRequest(input: DashboardRenderInput): void {
  const { req, res, dataDir, asOf, csrf, licensePublicKey, companyName: fallbackName } = input;
  const ledger = loadLedger(dataDir);
  const companyName = ledger.firmProfile === null ? fallbackName : resolveUiCompanyName(dataDir, undefined);
  if (ledger.accessSeats.length === 0) {
    const view = { status: getActiveLicenseStatus(dataDir, licensePublicKey), csrf };
    writeHtml(res, renderDashboardHtml(ledger, asOf, companyName, view));
    return;
  }
  const seat = seatFromRequest(req, ledger);
  if (seat === undefined) {
    writeHtml(res, renderSeatPickerHtml(ledger, csrf));
    return;
  }
  if (privilegedRole(seat.role)) {
    const view = { status: getActiveLicenseStatus(dataDir, licensePublicKey), csrf };
    writeHtml(res, renderDashboardHtml(ledger, asOf, companyName, view));
    return;
  }
  writeHtml(res, renderStaffDashboardHtml(ledger, seat, csrf, asOf));
}
