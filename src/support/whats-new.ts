/**
 * Dismissible first-launch What's New state stored in a non-vault file.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { parseJsonSafe, readBoundedUtf8, writeJsonAtomic } from '../core/index.ts';
import { assertSafeWhatsNewPath } from './whats-new-path.ts';

const STATE_FILENAME = 'whats-new-state.json';

/** Persisted What's New last-seen / dismissed versions. */
export interface WhatsNewState {
  readonly lastSeenVersion: string | null;
  readonly dismissedVersion: string | null;
}

/** Empty What's New state for a first launch. */
export function emptyWhatsNewState(): WhatsNewState {
  return { lastSeenVersion: null, dismissedVersion: null };
}

/** Default non-vault state path under a user-chosen data directory. */
export function defaultWhatsNewStatePath(dataDir: string): string {
  return assertSafeWhatsNewPath(join(dataDir, STATE_FILENAME));
}

function asState(raw: unknown): WhatsNewState {
  if (typeof raw !== 'object' || raw === null) return emptyWhatsNewState();
  const rec = raw as Record<string, unknown>;
  return {
    lastSeenVersion: typeof rec['lastSeenVersion'] === 'string' ? rec['lastSeenVersion'] : null,
    dismissedVersion: typeof rec['dismissedVersion'] === 'string' ? rec['dismissedVersion'] : null,
  };
}

/** Loads What's New state; missing files are treated as first launch. */
export function loadWhatsNewState(filePath: string): WhatsNewState {
  const safePath = assertSafeWhatsNewPath(filePath);
  if (!existsSync(safePath)) return emptyWhatsNewState();
  return asState(parseJsonSafe(readBoundedUtf8(safePath)));
}

/** Persists What's New state to a non-vault path. */
export function saveWhatsNewState(filePath: string, state: WhatsNewState): string {
  const safePath = assertSafeWhatsNewPath(filePath);
  writeJsonAtomic(safePath, state);
  return safePath;
}

/** True when What's New should be shown for currentVersion. */
export function shouldShowWhatsNew(state: WhatsNewState, currentVersion: string): boolean {
  if (state.dismissedVersion === currentVersion) return false;
  return state.lastSeenVersion !== currentVersion;
}

/** Marks currentVersion as seen without dismissing later versions. */
export function markWhatsNewSeen(filePath: string, currentVersion: string): WhatsNewState {
  const prior = loadWhatsNewState(filePath);
  const next: WhatsNewState = { lastSeenVersion: currentVersion, dismissedVersion: prior.dismissedVersion };
  saveWhatsNewState(filePath, next);
  return next;
}

/** Dismisses What's New for currentVersion. */
export function dismissWhatsNew(filePath: string, currentVersion: string): WhatsNewState {
  const next: WhatsNewState = { lastSeenVersion: currentVersion, dismissedVersion: currentVersion };
  saveWhatsNewState(filePath, next);
  return next;
}
