/**
 * Barrel export for staff isolation, workstation audit attribution, and access elevation.
 */
export {
  appendAttributedAuditEvent,
  detectAccessAnomalies,
  recordAccessEvent,
  resolveWorkstation,
  sanitizeWorkstation,
  REPEATED_DENIED_THRESHOLD,
  type AccessAnomaly,
  type AccessAuditContext,
  type AccessEventKind,
} from './audit.ts';
export {
  ACCESS_ROLES,
  assignEngagementReviewer,
  assignedEngagements,
  denyAccess,
  registerAccessSeat,
  requirePrivileged,
  resolveActor,
  tierForRole,
  type AccessTier,
  type ActorRef,
  type AssignEngagementInput,
  type RegisterSeatInput,
  type ResolvedActor,
} from './access-policy.ts';
export {
  activeGrants,
  approveAccessElevation,
  denyAccessElevation,
  endAccessSession,
  requestAccessElevation,
  type DecideElevationInput,
  type RequestElevationInput,
} from './access-elevation.ts';
export {
  listElevationRequests,
  queryScopedRealization,
  queryScopedStaff,
  queryScopedStaffMetrics,
  queryScopedTimeEntries,
  type ScopedQuery,
} from './access-control.ts';
export { COMPENSATION_FIELDS, redactCompensation } from './access-scope.ts';
/** Data contract or operation for {. */
export type {
  AccessElevationRequest,
  AccessRole,
  AccessSeat,
  ElevationGrant,
  ElevationScope,
  ElevationStatus,
  EngagementAssignment,
} from './types-access.ts';
export { queryScopedWip, type ScopedWipRow } from './access-wip.ts';
