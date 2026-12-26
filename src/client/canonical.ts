/**
 * Deterministic canonical JSON and SHA-256 helpers for client-file archives.
 */
import { createHash } from 'node:crypto';

const BLOCKED_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

function writeSafeProperty(target: Record<string, unknown>, key: string, value: unknown): void {
  if (BLOCKED_KEYS.has(key)) return;
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function canonicalArray(value: readonly unknown[]): unknown[] {
  return value.map((item) => canonicalize(item));
}

function canonicalObject(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value).sort((a, b) => a.localeCompare(b))) {
    const item = value[key];
    if (item !== undefined) writeSafeProperty(out, key, canonicalize(item));
  }
  return out;
}

/** Recursively sorts object keys so SHA-256 digests are order-invariant. */
export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return canonicalArray(value);
  if (typeof value === 'object' && value !== null) {
    return canonicalObject(value as Record<string, unknown>);
  }
  return value;
}

/** SHA-256 hex digest of canonical JSON. */
export function sha256Canonical(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(canonicalize(value))).digest('hex');
}
