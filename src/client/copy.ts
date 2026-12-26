/**
 * Prototype-safe deep copy used by lossless additive migration.
 */
import { fail } from '../core/errors.ts';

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

function copyArray(value: readonly unknown[]): unknown[] {
  return value.map((item) => deepCopySafe(item));
}

function copyObject(value: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(value, key)) continue;
    writeSafeProperty(out, key, deepCopySafe(value[key]));
  }
  return out;
}

/** Deep-copies JSON-like values while dropping prototype-pollution keys. */
export function deepCopySafe(value: unknown): unknown {
  if (Array.isArray(value)) return copyArray(value);
  if (typeof value === 'object' && value !== null) {
    return copyObject(value as Record<string, unknown>);
  }
  return value;
}

/** Asserts a value is a non-null JSON object. */
export function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail('INVALID_INPUT', `${label} must be a JSON object.`);
  }
  return deepCopySafe(value) as Record<string, unknown>;
}

/** Reads an array field, defaulting to empty when omitted. */
export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value.map((item) => deepCopySafe(item)) : [];
}

