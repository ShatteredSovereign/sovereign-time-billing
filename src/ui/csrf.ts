/**
 * Same-origin and CSRF checks for local UI mutations.
 * Chrome form POSTs with Referrer-Policy: no-referrer send Origin: null;
 * Sec-Fetch-Site: same-origin and Referer are accepted alongside CSRF tokens.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

const TOKEN_BYTES = 32;

/** Creates a hex CSRF token for one UI server process. */
export function createCsrfToken(): string {
  return randomBytes(TOKEN_BYTES).toString('hex');
}

function headerValue(req: IncomingMessage, name: string): string | undefined {
  const raw = req.headers[name];
  return typeof raw === 'string' ? raw : undefined;
}

function originFromUrl(raw: string | undefined): string | undefined {
  if (raw === undefined || raw.length === 0) return undefined;
  try {
    return new URL(raw).origin;
  } catch {
    // intentional-fallback: a malformed Origin/Referer is treated as cross-origin.
    return undefined;
  }
}

function isOpaqueOrigin(origin: string | undefined): boolean {
  return origin === undefined || origin.length === 0 || origin === 'null';
}

function fetchSiteSameOrigin(site: string | undefined): boolean | undefined {
  if (site === undefined) return undefined;
  return site === 'same-origin' || site === 'none';
}

function refererMatches(req: IncomingMessage, expectedOrigin: string): boolean {
  const referer = headerValue(req, 'referer');
  if (referer === undefined) return true;
  return originFromUrl(referer) === expectedOrigin;
}

/** True when Origin, Sec-Fetch-Site, or Referer matches the bound loopback origin. */
export function isSameOriginRequest(req: IncomingMessage, expectedOrigin: string): boolean {
  const origin = headerValue(req, 'origin');
  if (!isOpaqueOrigin(origin)) return origin === expectedOrigin;
  const siteOk = fetchSiteSameOrigin(headerValue(req, 'sec-fetch-site'));
  if (siteOk !== undefined) return siteOk;
  return refererMatches(req, expectedOrigin);
}

/** CSRF token from the dedicated header, or undefined when absent. */
export function csrfFromRequest(req: IncomingMessage): string | undefined {
  return headerValue(req, 'x-sovereign-csrf') ?? headerValue(req, 'x-csrf-token');
}

/** Constant-time comparison of the submitted CSRF token. */
export function csrfTokensMatch(expected: string, submitted: string | undefined): boolean {
  if (submitted === undefined) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(submitted, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
