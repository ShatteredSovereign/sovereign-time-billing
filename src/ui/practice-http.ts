/**
 * Shared JSON, CSRF, and bounded body helpers for practice UI mutations.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { TimeBillingError, parseJsonSafe } from '../core/index.ts';
import { csrfFromRequest, csrfTokensMatch, isSameOriginRequest } from './csrf.ts';

const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const MAX_BODY_BYTES = 16 * 1024;

/** JSON body accepted by practice UI mutations. */
export interface PracticeBody {
  [field: string]: unknown;
}

/** Per-request practice route context. */
export interface PracticeRouteContext {
  readonly res: ServerResponse;
  readonly dataDir: string;
  readonly csrfToken: string;
  readonly origin: string;
  readonly staffId?: string;
  readonly staffOnly?: boolean;
}

interface BodyCollector {
  readonly chunks: Buffer[];
  size: number;
}

/** Write a JSON response with the same security headers as the rest of the UI. */
export function sendPracticeJson(res: ServerResponse, status: number, payload: unknown): void {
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
  if (collector.size <= MAX_BODY_BYTES) {
    collector.chunks.push(chunk);
    return;
  }
  req.resume();
  reject(new TimeBillingError('FS_SECURITY', 'Practice payload exceeds max size'));
}

/** Read a bounded UTF-8 request body. */
export function readPracticeBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const collector: BodyCollector = { chunks: [], size: 0 };
    req.on('data', (chunk: Buffer) => { takeChunk(collector, req, chunk, reject); });
    req.on('end', () => { resolve(Buffer.concat(collector.chunks).toString('utf8')); });
    req.on('error', reject);
  });
}

/** Parse a JSON object body; arrays and primitives become an empty object. */
export function practiceBodyObject(raw: string): PracticeBody {
  if (raw.trim() === '') return {};
  const parsed: unknown = parseJsonSafe(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  return parsed as PracticeBody;
}

/** CSRF token from the dedicated header or the JSON body. */
export function practiceCsrf(req: IncomingMessage, body: PracticeBody): string | undefined {
  const fromBody = body['csrf'];
  return csrfFromRequest(req) ?? (typeof fromBody === 'string' ? fromBody : undefined);
}

/** Return a denial message when origin or CSRF checks fail. */
export function practiceCsrfDenied(req: IncomingMessage, ctx: PracticeRouteContext, body: PracticeBody): string | null {
  if (!isSameOriginRequest(req, ctx.origin)) return 'This request could not be confirmed. Reopen Time and Billing and try again.';
  if (!csrfTokensMatch(ctx.csrfToken, practiceCsrf(req, body))) return 'This request could not be confirmed. Reopen Time and Billing and try again.';
  return null;
}

/** Map engine errors onto HTTP status codes. */
export function practiceHttpStatus(err: TimeBillingError): number {
  if (err.code === 'NOT_FOUND') return HTTP_NOT_FOUND;
  if (err.code === 'STATE_CONFLICT' || err.code === 'TRUST_INSUFFICIENT') return HTTP_CONFLICT;
  if (err.code === 'RBAC_DENIED' || err.code === 'ACCESS_DENIED' || err.code === 'TRUST_COMMINGLING') return HTTP_FORBIDDEN;
  return HTTP_BAD_REQUEST;
}
