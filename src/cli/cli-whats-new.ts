/**
 * CLI helper for dismissible first-launch What's New state.
 */
import {
  defaultWhatsNewStatePath,
  dismissWhatsNew,
  loadWhatsNewState,
  markWhatsNewSeen,
  shouldShowWhatsNew,
} from '../support/whats-new.ts';
import { computeChangelogDelta } from '../support/changelog-delta.ts';
import { fail, readBoundedUtf8 } from '../core/index.ts';
import type { ParsedCliArgs } from './args.ts';

function resolveStatePath(args: ParsedCliArgs, dataDir: string): string {
  return args.flags.get('state') ?? defaultWhatsNewStatePath(dataDir);
}

function readChangelog(args: ParsedCliArgs): string {
  const filePath = args.flags.get('changelog') ?? 'CHANGELOG.md';
  try {
    return readBoundedUtf8(filePath);
  } catch {
    fail('INVALID_INPUT', `Unable to read changelog: ${filePath}`);
  }
}

/** Execute `stb whats-new` against a non-vault state file. */
export function runWhatsNewCommand(args: ParsedCliArgs, dataDir: string, currentVersion: string): unknown {
  const statePath = resolveStatePath(args, dataDir);
  if (args.bools.has('dismiss')) {
    return { dismissed: true, state: dismissWhatsNew(statePath, currentVersion) };
  }
  const state = loadWhatsNewState(statePath);
  const show = shouldShowWhatsNew(state, currentVersion);
  if (show) markWhatsNewSeen(statePath, currentVersion);
  const delta = computeChangelogDelta(state.lastSeenVersion ?? '0.0.0', readChangelog(args), currentVersion);
  return { show, currentVersion, statePath, delta };
}
