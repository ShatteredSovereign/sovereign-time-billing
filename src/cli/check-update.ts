/**
 * Manual opt-in update check against the npm registry (never runs automatically).
 */

export const CHECK_UPDATE_OK = 0;
export const CHECK_UPDATE_FAILED = 2;
export const CHECK_UPDATE_TIMEOUT_MS = 5000;
const HTTP_NOT_FOUND = 404;

export type CheckUpdateStatus = 'up-to-date' | 'update-available' | 'unpublished' | 'error';

/** Data contract for CheckUpdateResult. */
export interface CheckUpdateResult {
  readonly package: string;
  readonly currentVersion: string;
  readonly latestVersion: string | null;
  readonly updateAvailable: boolean;
  readonly status: CheckUpdateStatus;
  readonly message: string;
}

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)/;

/** Compare two semver core strings; returns >0 if latest > current. */
export function compareSemverCore(current: string, latest: string): number {
  const c = SEMVER_RE.exec(current);
  const l = SEMVER_RE.exec(latest);
  if (c === null || l === null) return 0;
  for (let i = 1; i <= 3; i += 1) {
    const diff = Number(l[i]) - Number(c[i]);
    if (diff !== 0) return diff;
  }
  return 0;
}

export type FetchLike = (url: string, init: { signal: AbortSignal }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

function makeResult(
  packageName: string,
  currentVersion: string,
  status: CheckUpdateStatus,
  message: string,
): CheckUpdateResult {
  return { package: packageName, currentVersion, latestVersion: null, updateAvailable: false, status, message };
}

function parseRegistryPayload(packageName: string, currentVersion: string, text: string): CheckUpdateResult {
  const parsed = JSON.parse(text) as { version?: unknown };
  const latest = typeof parsed.version === 'string' ? parsed.version : null;
  if (latest === null) return makeResult(packageName, currentVersion, 'error', 'Malformed npm registry response');
  const updateAvailable = compareSemverCore(currentVersion, latest) > 0;
  const message = updateAvailable
    ? `Update available: ${currentVersion} -> ${latest}. Run: npm install -g ${packageName}@latest`
    : `${packageName} ${currentVersion} is up to date.`;
  return {
    package: packageName,
    currentVersion,
    latestVersion: latest,
    updateAvailable,
    status: updateAvailable ? 'update-available' : 'up-to-date',
    message,
  };
}

/** Query npm registry for the latest version of packageName (manual invocation only). */
export async function checkNpmUpdate(
  packageName: string,
  currentVersion: string,
  fetchImpl: FetchLike = fetch,
): Promise<CheckUpdateResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => { controller.abort(); }, CHECK_UPDATE_TIMEOUT_MS);
  try {
    const url = `https://registry.npmjs.org/${encodeURIComponent(packageName)}/latest`;
    const res = await fetchImpl(url, { signal: controller.signal });
    if (res.status === HTTP_NOT_FOUND) return makeResult(packageName, currentVersion, 'unpublished', `${packageName} is not yet published on npm.`);
    if (!res.ok) return makeResult(packageName, currentVersion, 'error', `npm registry returned HTTP ${res.status}`);
    return parseRegistryPayload(packageName, currentVersion, await res.text());
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return makeResult(packageName, currentVersion, 'error', `Could not check npm: ${msg}`);
  } finally {
    clearTimeout(timer);
  }
}
