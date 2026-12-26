/**
 * Safe, atomic filesystem helpers:
 * - realpath containment with trailing separator (FM-008)
 * - cross-platform symlink rejection: lstat + O_NOFOLLOW + fstat (FM-031)
 * - temp-file + fsync + atomic rename (FM-006)
 * - prototype-pollution rejection on JSON parse (FM-014)
 */
import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fail } from './errors.ts';

const MAX_READ_BYTES = 16 * 1024 * 1024;
const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** Ensure a directory exists and is not a symlink. */
export function ensureSafeDir(dirPath: string): string {
  const resolved = resolve(dirPath);
  mkdirSync(resolved, { recursive: true });
  const lst = lstatSync(resolved);
  if (lst.isSymbolicLink() || !lst.isDirectory()) {
    fail('FS_SECURITY', `Refusing symlink or non-directory path: ${resolved}`);
  }
  return realpathSync(resolved);
}

/** Assert that targetPath resolves strictly inside rootDir (with trailing separator). */
export function assertInsideRoot(rootDir: string, targetPath: string): string {
  const realRoot = realpathSync(resolve(rootDir));
  const resolvedTarget = resolve(realRoot, targetPath);
  const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
  if (resolvedTarget !== realRoot && !resolvedTarget.startsWith(prefix)) {
    fail('FS_SECURITY', `Path escapes root directory: ${targetPath}`);
  }
  return resolvedTarget;
}

/** Read a UTF-8 file safely with symlink rejection and bounded size. */
export function readBoundedUtf8(filePath: string, maxBytes = MAX_READ_BYTES): string {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    fail('INVALID_INPUT', 'maxBytes must be a positive safe integer');
  }
  const lst = lstatSync(filePath);
  if (lst.isSymbolicLink()) {
    fail('FS_SECURITY', `Refusing to read symlink: ${filePath}`);
  }
  const noFollow = typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;
  const fd = openSync(filePath, fsConstants.O_RDONLY | noFollow);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) {
      fail('FS_SECURITY', `Refusing non-regular file: ${filePath}`);
    }
    if (st.size > maxBytes) {
      fail('FS_SECURITY', `File exceeds max size (${st.size} > ${maxBytes})`);
    }
    return readFileSync(fd, 'utf8');
  } finally {
    closeSync(fd);
  }
}

/** Parse JSON safely while rejecting prototype-pollution keys (FM-014). */
export function parseJsonSafe(raw: string): unknown {
  return JSON.parse(raw, (key, val: unknown) => {
    if (FORBIDDEN_KEYS.has(key)) {
      fail('STORAGE_CORRUPT', `Forbidden JSON key detected: ${key}`);
    }
    return val;
  });
}

/** Atomically write UTF-8 text via sibling temp file, fsync, and rename (FM-006). */
export function writeTextAtomic(filePath: string, content: string): void {
  const resolved = resolve(filePath);
  ensureSafeDir(dirname(resolved));
  const tmpPath = `${resolved}.${randomUUID()}.tmp`;
  const fd = openSync(tmpPath, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL, 0o600);
  try {
    writeSync(fd, content, 0, 'utf8');
    fsyncSync(fd);
  } catch (err) {
    closeSync(fd);
    safeUnlink(tmpPath);
    throw err;
  }
  closeSync(fd);
  renameSync(tmpPath, resolved);
}

function safeUnlink(target: string): void {
  try {
    unlinkSync(target);
  } catch {
    // intentional-fallback: best-effort temp cleanup during error unwind
  }
}

/** Atomically serialize and write a JSON document. */
export function writeJsonAtomic(filePath: string, value: unknown): void {
  writeTextAtomic(filePath, `${JSON.stringify(value, null, 2)}\n`);
}
