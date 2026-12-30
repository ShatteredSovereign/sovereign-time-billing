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
  type PracticeRouteContext,
} from './practice-http.ts';

const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;

/** POST `/api/practice`: run one setup, time, payment, or trust action and persist. */
export async function handlePracticePost(req: IncomingMessage, ctx: PracticeRouteContext): Promise<void> {
  try {
    const body = practiceBodyObject(await readPracticeBody(req));
    const denied = practiceCsrfDenied(req, ctx, body);
    if (denied !== null) {
      sendPracticeJson(ctx.res, HTTP_FORBIDDEN, { error: denied });
      return;
    }
    const result = applyPracticeAction(ctx.dataDir, body);
    sendPracticeJson(ctx.res, HTTP_OK, { ok: true, result });
  } catch (err) {
    if (err instanceof TimeBillingError) {
      sendPracticeJson(ctx.res, practiceHttpStatus(err), { error: err.message });
      return;
    }
    sendPracticeJson(ctx.res, 400, { error: 'The request could not be completed. Check your entries and try again.' });
  }
}
