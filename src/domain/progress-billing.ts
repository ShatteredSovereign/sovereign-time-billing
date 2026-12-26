/**
 * Milestone / progress billing schedules with budget-vs-actual realization tracking.
 */
import { assertNonNegativeCents, assertPositiveInt, fail, computePercentBps, sumCents } from '../core/index.ts';
import { appendAuditEvent } from './store.ts';
import type { TimeBillingLedger } from './types.ts';
import type { ProgressBudget } from './types-practice.ts';

const MAX_BUDGET_MINUTES = 1_000_000;

/** Input for setting an engagement progress / fixed-fee budget. */
export interface SetProgressBudgetInput {
  readonly engagementId: string;
  readonly budgetCents: number;
  readonly budgetMinutes: number;
}

/** Budget-vs-actual realization snapshot for a progress-billed engagement. */
export interface ProgressBillingStatus {
  readonly engagementId: string;
  readonly clientId: string;
  readonly budgetCents: number;
  readonly budgetMinutes: number;
  readonly billedMilestoneCents: number;
  readonly unbilledMilestoneCents: number;
  readonly actualTimeCents: number;
  readonly actualExpenseCents: number;
  readonly actualMinutes: number;
  readonly actualCostCents: number;
  readonly remainingBudgetCents: number;
  readonly billedRealizationBps: number;
  readonly actualVsBudgetBps: number;
}

/** Set or replace the progress-billing budget for an engagement. */
export function setProgressBudget(ledger: TimeBillingLedger, input: SetProgressBudgetInput): ProgressBudget {
  if (!ledger.engagements.some((e) => e.id === input.engagementId)) {
    fail('NOT_FOUND', `Engagement not found: ${input.engagementId}`);
  }
  const budget: ProgressBudget = {
    engagementId: input.engagementId,
    budgetCents: assertNonNegativeCents(input.budgetCents, 'budgetCents'),
    budgetMinutes: input.budgetMinutes === 0 ? 0 : assertPositiveInt(input.budgetMinutes, 'budgetMinutes', MAX_BUDGET_MINUTES),
  };
  const idx = ledger.progressBudgets.findIndex((b) => b.engagementId === input.engagementId);
  if (idx >= 0) ledger.progressBudgets[idx] = budget;
  else ledger.progressBudgets.push(budget);
  appendAuditEvent(ledger, 'progress:budget', null, input.engagementId);
  return budget;
}

function milestoneTotals(ledger: TimeBillingLedger, engagementId: string): { billed: number; unbilled: number } {
  const rows = ledger.milestones.filter((m) => m.engagementId === engagementId);
  return {
    billed: sumCents(rows.filter((m) => m.billedInvoiceId !== null).map((m) => m.amountCents)),
    unbilled: sumCents(rows.filter((m) => m.billedInvoiceId === null).map((m) => m.amountCents)),
  };
}

function actuals(ledger: TimeBillingLedger, engagementId: string): {
  timeCents: number; expenseCents: number; minutes: number; costCents: number;
} {
  const time = ledger.timeEntries.filter((t) => t.engagementId === engagementId);
  const expenses = ledger.expenses.filter((e) => e.engagementId === engagementId && e.billable);
  return {
    timeCents: sumCents(time.filter((t) => t.billable).map((t) => t.amountCents)),
    expenseCents: sumCents(expenses.map((e) => e.amountCents)),
    minutes: sumCents(time.map((t) => t.minutes)),
    costCents: sumCents(time.map((t) => t.costCents)),
  };
}

/** Compute budget-vs-actual realization for a progress-billed engagement. */
export function computeProgressBillingStatus(ledger: TimeBillingLedger, engagementId: string): ProgressBillingStatus {
  const engagement = ledger.engagements.find((e) => e.id === engagementId);
  if (engagement === undefined) fail('NOT_FOUND', `Engagement not found: ${engagementId}`);
  const stored = ledger.progressBudgets.find((b) => b.engagementId === engagementId);
  const budgetCents = stored?.budgetCents ?? engagement.fixedFeeCents;
  const budgetMinutes = stored?.budgetMinutes ?? 0;
  const ms = milestoneTotals(ledger, engagementId);
  const act = actuals(ledger, engagementId);
  const actualTotal = act.timeCents + act.expenseCents;
  return {
    engagementId, clientId: engagement.clientId, budgetCents, budgetMinutes,
    billedMilestoneCents: ms.billed, unbilledMilestoneCents: ms.unbilled,
    actualTimeCents: act.timeCents, actualExpenseCents: act.expenseCents,
    actualMinutes: act.minutes, actualCostCents: act.costCents,
    remainingBudgetCents: budgetCents - ms.billed,
    billedRealizationBps: computePercentBps(ms.billed, budgetCents),
    actualVsBudgetBps: computePercentBps(actualTotal, budgetCents),
  };
}
