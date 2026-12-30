/**
 * CSRF-protected practice mutations for setup, time, invoices, payments, and trust.
 */
import type { IncomingMessage } from 'node:http';
import { TimeBillingError } from '../core/index.ts';
import { applyPracticeAction } from './practice-actions.ts';
import {
  practiceBodyObject,
  practiceCsrfDenied,
  practiceHttpStatus,
  readPracticeBody,
  sendPracticeJson,
  type PracticeBody,
  type PracticeRouteContext,
} from './practice-http.ts';

const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const STAFF_ACTIONS: ReadonlySet<string> = new Set(['time', 'timer-start', 'timer-stop', 'heartbeat', 'idle-resolve']);

function allowStaffMutation(ctx: PracticeRouteContext, body: PracticeBody): boolean {
  if (ctx.staffOnly !== true) return true;
  const action = typeof body['action'] === 'string' ? body['action'] : '';
  if (!STAFF_ACTIONS.has(action)) return false;
  if (ctx.staffId !== undefined) body['staffId'] = ctx.staffId;
  return true;
}

/** POST `/api/practice`: run one setup, time, payment, or trust action and persist. */
export async function handlePracticePost(req: IncomingMessage, ctx: PracticeRouteContext): Promise<void> {
  try {
    const body = practiceBodyObject(await readPracticeBody(req));
    const denied = practiceCsrfDenied(req, ctx, body);
    if (denied !== null) {
      sendPracticeJson(ctx.res, HTTP_FORBIDDEN, { error: denied });
      return;
    }
    if (!allowStaffMutation(ctx, body)) {
      sendPracticeJson(ctx.res, HTTP_FORBIDDEN, { error: 'This seat can only save its own time.' });
      return;
    }
    const result = applyPracticeAction(ctx.dataDir, body);
    sendPracticeJson(ctx.res, HTTP_OK, { ok: true, result });
  } catch (err) {
    if (err instanceof TimeBillingError) {
      sendPracticeJson(ctx.res, practiceHttpStatus(err), { error: err.message });
      return;
    }
    sendPracticeJson(ctx.res, HTTP_BAD_REQUEST, { error: 'The request could not be completed. Check your entries and try again.' });
  }
}
