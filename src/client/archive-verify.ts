/**
 * Fail-closed verifier for sovereign.time-billing.client-archive.v1 binder archives.
 */
import { fail } from '../core/errors.ts';
import {
  containsRawSensitiveValue,
  containsRawSsnOrEin,
  isSensitiveArchiveKey,
} from './archive-mask.ts';
import { sha256Canonical } from './canonical.ts';
import { asRecord } from './copy.ts';
import type { ClientArchiveArtifactDigest, ClientBillingArchiveVerification } from './types.ts';
import { CLIENT_ARCHIVE_SCHEMA } from './types.ts';

const SHA256_HEX_LENGTH = 64;
const UNMASKED_MSG = 'Client billing archive contains an unmasked tax identifier or banking identifier.';

function assertNoRawFreeText(value: unknown): void {
  if (typeof value === 'string' && containsRawSsnOrEin(value)) fail('INVALID_INPUT', UNMASKED_MSG);
}

function inSensitiveContext(key: string | undefined, inherited: boolean): boolean {
  if (inherited) return true;
  return key !== undefined && isSensitiveArchiveKey(key);
}

function assertMaskedSensitive(value: unknown, sensitive: boolean): void {
  assertNoRawFreeText(value);
  if (!sensitive) return;
  if (containsRawSensitiveValue(value)) fail('INVALID_INPUT', UNMASKED_MSG);
}

function walkRawSensitiveId(value: unknown, key: string | undefined, inherited: boolean): void {
  const sensitive = inSensitiveContext(key, inherited);
  assertMaskedSensitive(value, sensitive);
  if (Array.isArray(value)) {
    for (const item of value) walkRawSensitiveId(item, key, sensitive);
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) {
    walkRawSensitiveId(child, childKey, sensitive);
  }
}

function requireSchema(rec: Record<string, unknown>): void {
  if (rec['schemaVersion'] !== CLIENT_ARCHIVE_SCHEMA) {
    fail('INVALID_INPUT', 'Client billing archive schemaVersion mismatch.');
  }
}

function asUnknownArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function labeled(prefix: string, items: readonly unknown[]): { id: string; payload: unknown }[] {
  return items.map((payload, idx) => ({ id: `${prefix}:${idx}`, payload }));
}

function artifactPayloads(rec: Record<string, unknown>): { id: string; payload: unknown }[] {
  return [
    ...labeled('file', asUnknownArray(rec['billingFiles'])),
    ...labeled('engagement', asUnknownArray(rec['engagements'])),
    ...labeled('invoice', asUnknownArray(rec['invoices'])),
    ...labeled('trust', asUnknownArray(rec['trustLedgers'])),
    ...labeled('rollover', asUnknownArray(rec['rolloverLinks'])),
  ];
}

function assertArtifactMatch(
  expected: { id: string; payload: unknown } | undefined,
  actual: ClientArchiveArtifactDigest | undefined,
): void {
  if (expected === undefined || actual === undefined) fail('INVALID_INPUT', 'Client billing archive artifact missing.');
  if (actual.id !== expected.id || actual.sha256 !== sha256Canonical(expected.payload)) {
    fail('INVALID_INPUT', `Client billing archive artifact digest mismatch: ${expected.id}`);
  }
}

function verifyArtifacts(rec: Record<string, unknown>): void {
  const listed = Array.isArray(rec['artifacts']) ? rec['artifacts'] as ClientArchiveArtifactDigest[] : [];
  const payloads = artifactPayloads(rec);
  if (listed.length !== payloads.length) fail('INVALID_INPUT', 'Client billing archive artifact count mismatch.');
  for (let i = 0; i < payloads.length; i += 1) assertArtifactMatch(payloads[i], listed[i]);
}

function verifyManifest(rec: Record<string, unknown>): string {
  const claimed = rec['manifestSha256'];
  if (typeof claimed !== 'string' || claimed.length !== SHA256_HEX_LENGTH) {
    fail('INVALID_INPUT', 'Client billing archive manifestSha256 is missing or malformed.');
  }
  const body = { ...rec };
  delete body['manifestSha256'];
  const actual = sha256Canonical(body);
  if (actual !== claimed) fail('INVALID_INPUT', 'Client billing archive manifest checksum mismatch.');
  return claimed;
}

/** Verifies schema, masked tax/banking ids, per-artifact digests, and the manifest checksum. */
export function verifyClientBillingArchive(raw: unknown): ClientBillingArchiveVerification {
  const rec = asRecord(raw, 'client billing archive');
  requireSchema(rec);
  if (typeof rec['clientId'] !== 'string') fail('INVALID_INPUT', 'Client billing archive clientId is required.');
  walkRawSensitiveId(rec, undefined, false);
  verifyArtifacts(rec);
  const manifestSha256 = verifyManifest(rec);
  return { ok: true, clientId: rec['clientId'], manifestSha256 };
}
