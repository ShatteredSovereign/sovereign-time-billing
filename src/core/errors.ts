/**
 * Typed fail-closed error hierarchy for sovereign-time-billing.
 */

/** Data contract or operation for TimeBillingErrorCode. */
export type TimeBillingErrorCode =
  | 'INVALID_INPUT'
  | 'NOT_FOUND'
  | 'TRUST_INSUFFICIENT'
  | 'TRUST_COMMINGLING'
  | 'TRUST_OUT_OF_BALANCE'
  | 'RBAC_DENIED'
  | 'SEGREGATION_OF_DUTIES'
  | 'STATE_CONFLICT'
  | 'FS_SECURITY'
  | 'STORAGE_CORRUPT'
  | 'GL_UNBALANCED'
  | 'ACCESS_DENIED';

/** Structured domain error carrying a stable machine-readable code. */
export class TimeBillingError extends Error {
  readonly code: TimeBillingErrorCode;

  constructor(code: TimeBillingErrorCode, message: string) {
    super(message);
    this.name = 'TimeBillingError';
    this.code = code;
  }
}

/** Throw a typed TimeBillingError. */
export function fail(code: TimeBillingErrorCode, message: string): never {
  throw new TimeBillingError(code, message);
}
