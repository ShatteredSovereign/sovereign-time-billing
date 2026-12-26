/**
 * sovereign.module.v1 Bolt-In Contract types.
 * Zero runtime dependency on sovereign-accounting; structurally identical contract.
 */

/** Canonical contract version for Sovereign Accounting bolted-in modules. */
export const SOVEREIGN_MODULE_CONTRACT = 'sovereign.module.v1';

/** Module-specific contract tag for sovereign-time-billing. */
export const TIME_BILLING_CONTRACT_TAG = 'sovereign.time-billing.v1';

/** Module identifier inside the Sovereign suite. */
export type TimeBillingModuleId = 'time-billing';

/** Declarative manifest for a bolted-in suite module. */
export interface ModuleManifest {
  readonly contract: typeof SOVEREIGN_MODULE_CONTRACT;
  readonly moduleContractTag: typeof TIME_BILLING_CONTRACT_TAG;
  readonly id: TimeBillingModuleId;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly required: boolean;
  readonly defaultEnabled: boolean;
  readonly navRoutes: readonly string[];
  readonly dataTables: readonly string[];
}

/** Active seat role carried on the shared top-bar context bus. */
export type ContextSeatRole =
  | 'owner'
  | 'partner'
  | 'manager'
  | 'preparer'
  | 'reviewer'
  | 'bookkeeper'
  | 'read-only';

/** Shared top-bar context state broadcast to every active module. */
export interface SuiteContextState {
  readonly activeCompanyId: string | null;
  readonly activeCompanyName: string;
  readonly activeBooksPath: string | null;
  readonly taxYear: number;
  readonly activeSeatId: string | null;
  readonly activeSeatName: string;
  readonly activeSeatRole: ContextSeatRole;
  readonly updatedAt: string;
}

/** Permission actions governed by RBAC and segregation of duties. */
export type TimeBillingAction =
  | 'time:read'
  | 'time:write'
  | 'wip:adjust'
  | 'wip:approve'
  | 'invoice:create'
  | 'invoice:approve'
  | 'payment:record'
  | 'trust:deposit'
  | 'trust:transfer'
  | 'gl:export';
