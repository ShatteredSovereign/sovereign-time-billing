/**
 * Offline Keep-a-Changelog / release-manifest delta.
 * User-initiated only: this module never performs network I/O.
 */
import {
  parseChangelog,
  type ChangelogSection,
  type ChangelogVersionDelta,
} from './changelog-parse.ts';

export { parseChangelog, type ChangelogSection, type ChangelogVersionDelta } from './changelog-parse.ts';

/** Aggregated multi-version delta between current and a newer release. */
export interface ChangelogDelta {
  readonly currentVersion: string;
  readonly targetVersion: string;
  readonly versions: readonly ChangelogVersionDelta[];
  readonly features: readonly string[];
  readonly bugFixes: readonly string[];
  readonly taxLawUpdates: readonly string[];
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)/;

function compareSemver(a: string, b: string): number {
  const left = SEMVER_RE.exec(a);
  const right = SEMVER_RE.exec(b);
  if (left === null || right === null) return a.localeCompare(b);
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(left[i]) - Number(right[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

function isNewerThan(version: string, current: string): boolean {
  if (version.toLowerCase() === 'unreleased') return true;
  return compareSemver(version, current) > 0;
}

function isAtMostTarget(version: string, target: string | undefined): boolean {
  if (target === undefined) return true;
  if (version.toLowerCase() === 'unreleased') return target.toLowerCase() === 'unreleased';
  if (target.toLowerCase() === 'unreleased') return true;
  return compareSemver(version, target) <= 0;
}

function flatten(blocks: readonly ChangelogVersionDelta[], key: ChangelogSection): string[] {
  return blocks.flatMap((block) => [...block[key]]);
}

function latestTarget(blocks: readonly ChangelogVersionDelta[], current: string): string {
  if (blocks.some((block) => block.version.toLowerCase() === 'unreleased')) return 'Unreleased';
  const numbered = blocks.filter((block) => isNewerThan(block.version, current));
  if (numbered.length === 0) return current;
  return numbered.reduce((best, block) => (compareSemver(block.version, best) > 0 ? block.version : best), numbered[0]?.version ?? current);
}

/** Computes an aggregated multi-version delta from a changelog document. */
export function computeChangelogDelta(
  currentVersion: string,
  changelogText: string,
  targetVersion?: string,
): ChangelogDelta {
  const blocks = parseChangelog(changelogText);
  const target = targetVersion ?? latestTarget(blocks, currentVersion);
  const selected = blocks.filter((block) => isNewerThan(block.version, currentVersion) && isAtMostTarget(block.version, target));
  return {
    currentVersion,
    targetVersion: target,
    versions: selected,
    features: flatten(selected, 'features'),
    bugFixes: flatten(selected, 'bugFixes'),
    taxLawUpdates: flatten(selected, 'taxLawUpdates'),
  };
}

function asStringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function manifestBlock(raw: unknown): ChangelogVersionDelta | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec['version'] !== 'string') return null;
  return {
    version: rec['version'],
    features: asStringList(rec['features'] ?? rec['Features']),
    bugFixes: asStringList(rec['bugFixes'] ?? rec['bug_fixes']),
    taxLawUpdates: asStringList(rec['taxLawUpdates'] ?? rec['tax_law_updates']),
  };
}

function manifestMarkdown(blocks: readonly ChangelogVersionDelta[]): string {
  return blocks.map((block) => [
    `## [${block.version}]`,
    '### Features',
    ...block.features.map((item) => `- ${item}`),
    '### Bug fixes',
    ...block.bugFixes.map((item) => `- ${item}`),
    '### Tax-law updates',
    ...block.taxLawUpdates.map((item) => `- ${item}`),
  ].join('\n')).join('\n');
}

/** Computes a delta from a JSON release manifest (`versions` array or a single version object). */
export function computeManifestDelta(
  currentVersion: string,
  manifest: unknown,
  targetVersion?: string,
): ChangelogDelta {
  const rec = typeof manifest === 'object' && manifest !== null ? manifest as Record<string, unknown> : {};
  const rows = Array.isArray(rec['versions']) ? rec['versions'] : [manifest];
  const blocks = rows.map(manifestBlock).filter((row): row is ChangelogVersionDelta => row !== null);
  return computeChangelogDelta(currentVersion, manifestMarkdown(blocks), targetVersion);
}
