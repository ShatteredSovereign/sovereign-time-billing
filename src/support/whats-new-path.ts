/**
 * Fail-closed path guard for What's New state files.
 * Vault, secret, and credential paths are refused on Windows, macOS, and Ubuntu.
 */
import { resolve } from 'node:path';
import { fail } from '../core/errors.ts';

const FORBIDDEN_SEGMENTS: ReadonlySet<string> = new Set([
  '.vault',
  'vault',
  '.env',
  'secrets',
  'credentials',
  '.ssh',
  'id_rsa',
  'id_ed25519',
]);

function normalizeForGuard(filePath: string): string {
  return resolve(filePath.replaceAll('\\', '/')).replaceAll('\\', '/').toLowerCase();
}

function segmentsOf(normalized: string): string[] {
  return normalized.split('/').filter((part) => part.length > 0);
}

function hasForbiddenSegment(normalized: string): boolean {
  return segmentsOf(normalized).some((part) => FORBIDDEN_SEGMENTS.has(part) || part.startsWith('.env'));
}

function hasVaultPath(normalized: string): boolean {
  return normalized.includes('/.sovereign/vault') || normalized.endsWith('/.sovereign/vault')
    || normalized.includes('/.vault/') || normalized.endsWith('/.vault');
}

/** Refuses vault, secret, and credential paths for What's New state. */
export function assertSafeWhatsNewPath(filePath: string): string {
  if (filePath.trim().length === 0) fail('FS_SECURITY', 'What\'s New state path must not be empty.');
  const resolved = resolve(filePath.replaceAll('\\', '/'));
  const normalized = normalizeForGuard(filePath);
  if (hasVaultPath(normalized) || hasForbiddenSegment(normalized)) {
    fail('FS_SECURITY', 'What\'s New state refuses vault, secret, and credential paths.');
  }
  return resolved;
}
