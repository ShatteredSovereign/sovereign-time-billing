/**
 * Readable labels for stored codes shown in the local UI and on invoices.
 * Lookups use ReadonlyMap so untrusted tokens cannot walk object prototypes.
 */

const MONEY_LABELS: ReadonlyMap<string, string> = new Map([
  ['ach', 'ACH'],
  ['check', 'Check'],
  ['wire', 'Wire'],
  ['card', 'Card'],
  ['trust-transfer', 'Trust transfer'],
  ['deposit', 'Deposit'],
  ['disbursement', 'Third-party payment'],
  ['refund', 'Refund'],
  ['transfer-to-operating', 'Transfer to operating'],
  ['firm-buffer-deposit', 'Firm buffer deposit'],
  ['bank-fee', 'Bank fee'],
  ['draft', 'Draft'],
  ['approved', 'Issued'],
  ['issued', 'Issued'],
  ['paid', 'Paid'],
  ['void', 'Void'],
  ['time', 'Time'],
  ['expense', 'Expense'],
  ['milestone', 'Milestone'],
  ['wip-adjustment', 'WIP adjustment'],
  ['discount', 'Client discount'],
  ['retainer', 'Retainer'],
  ['subscription', 'Subscription'],
  ['replenishment', 'Replenishment'],
]);

const WORK_LABELS: ReadonlyMap<string, string> = new Map([
  ['billable', 'Billable'],
  ['non_billable', 'Non-billable'],
  ['admin', 'Admin'],
  ['pto', 'Paid time off'],
  ['cpe', 'Continuing education'],
  ['tax', 'Tax'],
  ['audit', 'Audit'],
  ['advisory', 'Advisory'],
  ['bookkeeping', 'Bookkeeping'],
  ['hourly', 'Hourly'],
  ['fixed-fee', 'Fixed fee'],
  ['progress', 'Progress'],
  ['active', 'Active'],
  ['archived', 'Archived'],
  ['manual', 'Manual'],
  ['timer', 'Timer'],
  ['passive', 'Automatic'],
  ['suggested', 'Suggested'],
  ['confirmed', 'Confirmed'],
  ['billed', 'Billed'],
  ['written_off', 'Written off'],
  ['dismissed', 'Dismissed'],
]);

const ROLE_LABELS: ReadonlyMap<string, string> = new Map([
  ['owner', 'Owner'],
  ['partner', 'Partner'],
  ['payroll_admin', 'Payroll administrator'],
  ['manager', 'Manager'],
  ['senior', 'Senior'],
  ['reviewer', 'Reviewer'],
  ['preparer', 'Preparer'],
  ['staff', 'Staff'],
  ['bookkeeper', 'Bookkeeper'],
  ['read-only', 'Read only'],
  ['same_scope', 'Same scope'],
  ['scope_expanded', 'Scope expanded'],
  ['scope_reduced', 'Scope reduced'],
  ['new_engagement', 'New engagement'],
  ['scope-creep', 'Scope creep'],
  ['efficiency', 'Staff efficiency'],
  ['client-goodwill', 'Client goodwill'],
  ['fixed-fee-cap', 'Fixed-fee cap'],
  ['billing-error', 'Billing error'],
  ['partner-discretion', 'Partner discretion'],
  ['nonprofit', 'Nonprofit'],
  ['legacy_client', 'Long-standing client'],
  ['courtesy', 'Courtesy'],
  ['bundle', 'Bundle'],
  ['custom', 'Custom'],
  ['keep', 'Keep the idle time'],
  ['reassign', 'Move idle time to another engagement'],
  ['move_to_overhead', 'Move idle time to firm overhead'],
  ['trim_discard', 'Discard the idle time'],
  ['carve-out', 'Carve-out'],
  ['owner_billing_action', 'Owner billing action'],
  ['timeline_trim', 'Timeline trim'],
  ['carve_out', 'Carve-out'],
  ['write_adjustment', 'Write adjustment'],
  ['review_transition', 'Review change'],
  ['crash_recover', 'Crash recovery'],
  ['idle_resolve', 'Idle time reviewed'],
  ['runaway_resolve', 'Runaway timer resolved'],
  ['access:denied', 'Access denied'],
  ['access:seat-register', 'Seat saved'],
  ['wip:propose', 'Write-down proposed'],
  ['wip:approved', 'Write-down approved'],
  ['wip:rejected', 'Write-down rejected'],
  ['trust:deposit', 'Trust deposit'],
  ['trust:refund', 'Trust refund'],
  ['trust:disbursement', 'Trust payment'],
  ['trust:transfer-to-operating', 'Trust transfer'],
  ['invoice:create', 'Invoice created'],
  ['invoice:approve', 'Invoice issued'],
  ['payment:record', 'Payment recorded'],
  ['staff:add', 'Staff added'],
  ['client:add', 'Client added'],
  ['engagement:add', 'Engagement added'],
  ['time:add', 'Time added'],
  ['sub_threshold_noise', 'Too short to bill'],
  ['runaway_timer_capped', 'Timer ran too long'],
]);

function titleCaseWords(value: string): string {
  return value.replace(/[:_/-]+/g, ' ').replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

function lookupLabel(code: string): string | undefined {
  return MONEY_LABELS.get(code) ?? WORK_LABELS.get(code) ?? ROLE_LABELS.get(code);
}

/** Return a readable label for a stored code, or the original text when unknown. */
export function readableLabel(code: string): string {
  return lookupLabel(code) ?? code;
}

/** Turn an audit or timeline code into buyer-facing words. */
export function readableAction(code: string): string {
  const known = lookupLabel(code);
  if (known !== undefined) return known;
  return titleCaseWords(code);
}

/** Capitalize a buyer-facing invoice status such as Draft or Issued. */
export function invoiceStatusLabel(status: string): string {
  const label = readableLabel(status === 'approved' ? 'issued' : status);
  return label.length === 0 ? label : label.charAt(0).toUpperCase() + label.slice(1);
}
