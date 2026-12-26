/**
 * RBAC and segregation-of-duties compatibility with sovereign-accounting Firm Server.
 * Uses ReadonlyMap / ReadonlySet lookups (FM-026) and fail-closed checks.
 */
import { fail } from '../core/errors.ts';
import type { ContextSeatRole, SuiteContextState, TimeBillingAction } from './types.ts';

const ALL_ACTIONS: readonly TimeBillingAction[] = [
  'time:read',
  'time:write',
  'wip:adjust',
  'wip:approve',
  'invoice:create',
  'invoice:approve',
  'payment:record',
  'trust:deposit',
  'trust:transfer',
  'gl:export',
];

const ROLE_ACTIONS: ReadonlyMap<ContextSeatRole, ReadonlySet<TimeBillingAction>> = new Map([
  ['owner', new Set<TimeBillingAction>(ALL_ACTIONS)],
  ['partner', new Set<TimeBillingAction>(ALL_ACTIONS)],
  [
    'manager',
    new Set<TimeBillingAction>([
      'time:read',
      'time:write',
      'wip:adjust',
      'wip:approve',
      'invoice:create',
      'invoice:approve',
      'payment:record',
      'trust:deposit',
      'trust:transfer',
      'gl:export',
    ]),
  ],
  [
    'reviewer',
    new Set<TimeBillingAction>(['time:read', 'wip:approve', 'invoice:approve', 'gl:export']),
  ],
  [
    'preparer',
    new Set<TimeBillingAction>(['time:read', 'time:write', 'wip:adjust', 'invoice:create']),
  ],
  [
    'bookkeeper',
    new Set<TimeBillingAction>(['time:read', 'time:write', 'invoice:create', 'payment:record', 'trust:deposit', 'gl:export']),
  ],
  ['read-only', new Set<TimeBillingAction>(['time:read'])],
]);

/** Return true if a role is allowed to perform a Time & Billing action. */
export function canPerformAction(role: ContextSeatRole, action: TimeBillingAction): boolean {
  const perms = ROLE_ACTIONS.get(role);
  return perms !== undefined && perms.has(action);
}

/** Assert that the active seat context has permission for the requested action. */
export function assertSeatPermission(
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
  action: TimeBillingAction,
): void {
  if (!canPerformAction(context.activeSeatRole, action)) {
    fail(
      'RBAC_DENIED',
      `Role "${context.activeSeatRole}" is not permitted to perform "${action}"`,
    );
  }
}

/**
 * Enforce segregation of duties: when a firm seat (non-solo-owner) attempts to approve
 * a WIP adjustment or invoice they created themselves, fail closed.
 */
export function assertSegregationOfDuties(
  context: Pick<SuiteContextState, 'activeSeatRole' | 'activeSeatId'>,
  createdBySeatId: string | null,
  subjectLabel: string,
): void {
  if (context.activeSeatRole === 'owner') return;
  if (createdBySeatId === null || context.activeSeatId === null) return;
  if (createdBySeatId === context.activeSeatId) {
    fail(
      'SEGREGATION_OF_DUTIES',
      `Seat "${context.activeSeatId}" cannot approve their own ${subjectLabel}`,
    );
  }
}
