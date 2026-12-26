/**
 * Keep-a-Changelog parser with Windows/macOS/Ubuntu newline handling.
 */

export type ChangelogSection = 'features' | 'bugFixes' | 'taxLawUpdates';

/** One changelog version block. */
export interface ChangelogVersionDelta {
  readonly version: string;
  readonly features: readonly string[];
  readonly bugFixes: readonly string[];
  readonly taxLawUpdates: readonly string[];
}

const VERSION_HEADING = /^##\s+\[([^\]]+)\]/;
const SECTION_HEADING = /^###\s+(.+)$/;

function normalizeNewlines(text: string): string {
  return text.replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

function sectionKey(heading: string): ChangelogSection | null {
  const key = heading.trim().toLowerCase();
  if (key === 'features' || key === 'added') return 'features';
  if (key === 'bug fixes' || key === 'fixed') return 'bugFixes';
  if (key === 'tax-law updates' || key === 'tax law updates') return 'taxLawUpdates';
  return null;
}

function emptyDelta(version: string): ChangelogVersionDelta {
  return { version, features: [], bugFixes: [], taxLawUpdates: [] };
}

function pushItem(block: ChangelogVersionDelta, section: ChangelogSection, item: string): ChangelogVersionDelta {
  return { ...block, [section]: [...block[section], item] };
}

function parseBullet(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('- ')) return null;
  return trimmed.slice(2).trim();
}

interface ParseState {
  readonly blocks: ChangelogVersionDelta[];
  current: ChangelogVersionDelta | null;
  section: ChangelogSection | null;
}

function applyVersionHeading(state: ParseState, version: string): void {
  if (state.current !== null) state.blocks.push(state.current);
  state.current = emptyDelta(version);
  state.section = null;
}

function applyChangelogLine(state: ParseState, line: string): void {
  const versionMatch = VERSION_HEADING.exec(line);
  if (versionMatch !== null && versionMatch[1] !== undefined) {
    applyVersionHeading(state, versionMatch[1]);
    return;
  }
  const sectionMatch = SECTION_HEADING.exec(line);
  if (sectionMatch !== null && sectionMatch[1] !== undefined) {
    state.section = sectionKey(sectionMatch[1]);
    return;
  }
  const item = parseBullet(line);
  if (state.current !== null && state.section !== null && item !== null) {
    state.current = pushItem(state.current, state.section, item);
  }
}

/** Parses a Keep-a-Changelog document into version blocks. */
export function parseChangelog(markdown: string): ChangelogVersionDelta[] {
  const state: ParseState = { blocks: [], current: null, section: null };
  for (const line of normalizeNewlines(markdown).split('\n')) applyChangelogLine(state, line);
  if (state.current !== null) state.blocks.push(state.current);
  return state.blocks;
}
