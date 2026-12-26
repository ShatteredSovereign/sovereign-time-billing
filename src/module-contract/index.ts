/**
 * sovereign.module.v1 bolt-in contract barrel export.
 */
export {
  SOVEREIGN_MODULE_CONTRACT,
  TIME_BILLING_CONTRACT_TAG,
  type ContextSeatRole,
  type ModuleManifest,
  type SuiteContextState,
  type TimeBillingAction,
  type TimeBillingModuleId,
} from './types.ts';
export {
  TIME_BILLING_MANIFEST,
  createStandaloneContext,
  resolveModuleDataDir,
} from './manifest.ts';
export {
  assertSeatPermission,
  assertSegregationOfDuties,
  canPerformAction,
} from './rbac.ts';
