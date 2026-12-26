/**
 * User-initiated offline changelog/manifest delta for `stb check-update`.
 * Never performs network I/O.
 */
import { fail, parseJsonSafe, readBoundedUtf8 } from '../core/index.ts';
import { computeChangelogDelta, computeManifestDelta, type ChangelogDelta } from '../support/changelog-delta.ts';
import type { ParsedCliArgs } from './args.ts';

function readLocalFile(filePath: string): string {
  try {
    return readBoundedUtf8(filePath);
  } catch {
    fail('INVALID_INPUT', `Unable to read local update file: ${filePath}`);
  }
}

function deltaFromChangelog(currentVersion: string, filePath: string, target: string | undefined): ChangelogDelta {
  return computeChangelogDelta(currentVersion, readLocalFile(filePath), target);
}

function deltaFromManifest(currentVersion: string, filePath: string, target: string | undefined): ChangelogDelta {
  return computeManifestDelta(currentVersion, parseJsonSafe(readLocalFile(filePath)), target);
}

/** True when check-update was asked to use a local changelog or manifest. */
export function hasLocalUpdateSource(args: ParsedCliArgs): boolean {
  return args.flags.has('changelog') || args.flags.has('manifest');
}

/** Computes an offline multi-version delta from --changelog or --manifest. */
export function computeLocalUpdateDelta(args: ParsedCliArgs, currentVersion: string): ChangelogDelta {
  const target = args.flags.get('to');
  const changelog = args.flags.get('changelog');
  if (changelog !== undefined) return deltaFromChangelog(currentVersion, changelog, target);
  const manifest = args.flags.get('manifest');
  if (manifest !== undefined) return deltaFromManifest(currentVersion, manifest, target);
  fail('INVALID_INPUT', 'check-update local delta requires --changelog or --manifest.');
}

/** Formats a changelog delta for human-readable CLI output. */
export function formatChangelogDelta(delta: ChangelogDelta): string {
  const lines = [
    `Update delta ${delta.currentVersion} -> ${delta.targetVersion}`,
    `Features: ${delta.features.length}`,
    ...delta.features.map((item) => `  - ${item}`),
    `Bug fixes: ${delta.bugFixes.length}`,
    ...delta.bugFixes.map((item) => `  - ${item}`),
    `Tax-law updates: ${delta.taxLawUpdates.length}`,
    ...delta.taxLawUpdates.map((item) => `  - ${item}`),
  ];
  return `${lines.join('\n')}\n`;
}
