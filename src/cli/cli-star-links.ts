/**
 * Interactive Star & Feedback links for --help and feedback (zero CI/pipe/JSON noise).
 */

export const REPOSITORY_URL = 'https://github.com/ShatteredSovereign/sovereign-time-billing';
export const ISSUES_URL = `${REPOSITORY_URL}/issues`;

export const STAR_LINKS_HELP =
  '\n\nEnjoying sovereign-time-billing?\n' +
  `  Star it on GitHub: ${REPOSITORY_URL}\n` +
  `  Send feedback:     stb feedback  (${ISSUES_URL})`;

export const STAR_LINKS_FEEDBACK =
  `\nIf sovereign-time-billing is useful, a star helps others find it: ${REPOSITORY_URL}\n`;

/** Data contract for TerminalFacts. */
export interface TerminalFacts {
  readonly stdoutIsTty: boolean;
  readonly stdinIsTty: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly argv: readonly string[];
}

const CI_VARS = ['CI', 'CONTINUOUS_INTEGRATION', 'GITHUB_ACTIONS', 'BUILD_NUMBER', 'TF_BUILD'] as const;

function isCi(env: TerminalFacts['env']): boolean {
  return CI_VARS.some((k) => {
    const v = env[k];
    return v !== undefined && v !== '' && v.toLowerCase() !== 'false' && v !== '0';
  });
}

function wantsJson(argv: readonly string[]): boolean {
  return argv.some((a, i) => a === '--json' || a === '--format=json' || (a === '--format' && argv[i + 1] === 'json'));
}

/** True only for a person at an interactive terminal outside CI without --json. */
export function showStarLinks(facts: TerminalFacts): boolean {
  return facts.stdoutIsTty && facts.stdinIsTty && !isCi(facts.env) && !wantsJson(facts.argv);
}
