/**
 * Seat identity for the local UI. Browser navigations cannot send custom headers,
 * so the selected seat is also stored in a same-site cookie.
 */
import type { IncomingMessage } from 'node:http';
import type { AccessSeat, TimeBillingLedger } from '../domain/index.ts';

const COOKIE_NAME = 'stb-seat';

function cookieValue(header: string | undefined, name: string): string | undefined {
  if (header === undefined) return undefined;
  for (const part of header.split(';')) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${name}=`)) return decodeURIComponent(trimmed.slice(name.length + 1));
  }
  return undefined;
}

/** Seat id from the access header or the UI cookie. */
export function seatIdFromRequest(req: IncomingMessage): string | undefined {
  const header = req.headers['x-stb-seat-id'];
  if (typeof header === 'string' && header.trim() !== '') return header.trim();
  return cookieValue(typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined, COOKIE_NAME);
}

/** Active seat for this request, if the registry contains it. */
export function seatFromRequest(req: IncomingMessage, ledger: TimeBillingLedger): AccessSeat | undefined {
  const seatId = seatIdFromRequest(req);
  if (seatId === undefined) return undefined;
  return ledger.accessSeats.find((s) => s.seatId === seatId && s.active);
}

/** True when the role may open the firm-wide dashboard. */
export function privilegedRole(role: string): boolean {
  return role === 'owner' || role === 'partner' || role === 'payroll_admin';
}
