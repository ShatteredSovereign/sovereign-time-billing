/**
 * sovereign.module.v1 manifest and non-destructive storage path resolver.
 */
import { dirname, join } from 'node:path';
import { assertInsideRoot, assertSafeId, ensureSafeDir } from '../core/index.ts';
import {
  SOVEREIGN_MODULE_CONTRACT,
  TIME_BILLING_CONTRACT_TAG,
  type ModuleManifest,
  type SuiteContextState,
} from './types.ts';

/** Canonical module manifest exported for sovereign-accounting bolt-in discovery. */
export const TIME_BILLING_MANIFEST: ModuleManifest = {
  contract: SOVEREIGN_MODULE_CONTRACT,
  moduleContractTag: TIME_BILLING_CONTRACT_TAG,
  id: 'time-billing',
  name: 'Time & Billing',
  version: '0.1.0',
  description: 'CPA firm & solo-practice engagements, timers, WIP realization, batch invoicing, AR aging, and segregated IOLTA trust accounting.',
  required: false,
  defaultEnabled: true,
  navRoutes: ['/time-billing', '/time-billing/wip', '/time-billing/invoices', '/time-billing/trust'],
  dataTables: [
    'tb_clients',
    'tb_staff',
    'tb_engagements',
    'tb_time_entries',
    'tb_expenses',
    'tb_wip_adjustments',
    'tb_invoices',
    'tb_payments',
    'tb_trust_transactions',
  ],
};

function trimmedOrNull(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Resolve the non-destructive module data directory ('time-billing/') for standalone or bolted-in mode.
 * Toggling the module OFF in the host shell never deletes or modifies this folder.
 */
export function resolveModuleDataDir(
  baseDir: string,
  context?: Pick<SuiteContextState, 'activeCompanyId' | 'activeBooksPath'>,
): string {
  const booksPath = trimmedOrNull(context?.activeBooksPath);
  if (booksPath !== null) {
    const booksParent = ensureSafeDir(dirname(booksPath));
    return ensureSafeDir(assertInsideRoot(booksParent, 'time-billing'));
  }
  const safeBase = ensureSafeDir(baseDir);
  const companyId = trimmedOrNull(context?.activeCompanyId);
  if (companyId !== null) {
    const cid = assertSafeId(companyId, 'activeCompanyId');
    return ensureSafeDir(assertInsideRoot(safeBase, join('companies', cid, 'time-billing')));
  }
  return ensureSafeDir(assertInsideRoot(safeBase, 'time-billing'));
}

/** Return a standalone default SuiteContextState when running outside sovereign-accounting. */
export function createStandaloneContext(companyName = 'Solo Practice', taxYear = new Date().getUTCFullYear()): SuiteContextState {
  return {
    activeCompanyId: 'standalone',
    activeCompanyName: companyName,
    activeBooksPath: null,
    taxYear,
    activeSeatId: 'owner-local',
    activeSeatName: 'Local Owner',
    activeSeatRole: 'owner',
    updatedAt: new Date().toISOString(),
  };
}
