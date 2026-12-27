/**
 * Standalone CLI entrypoint for sovereign-time-billing (stb).
 */
import { TimeBillingError } from '../core/index.ts';
import { redactEinTinText } from '../support/entity-profile.ts';
import { parseCliArgs, type ParsedCliArgs } from './args.ts';
import { runCheckUpdateMeta, runWhatsNewMeta, type FetchLike } from './check-update.ts';
import { ISSUES_URL, STAR_LINKS_FEEDBACK, STAR_LINKS_HELP, showStarLinks, type TerminalFacts } from './cli-star-links.ts';
import { runCoreCommand } from './commands.ts';
import { runBillingCommand } from './commands-billing.ts';
import { enforceLegacyCliScope, runAccessCommand, runHybridCommand, runPracticeCommand } from './cli-hybrid.ts';
import { BILLING_HELP, LICENSE_HELP, TOOL_RELEASE_DATE, buildAgeHintLine, renderBillingFromParsed, renderSupportInfoFromParsed, runLicenseCommand, SUPPORT_INFO_HELP } from './update-notice.ts';
import { launchTimeBillingUi } from './ui-launch.ts';

/** Data contract or operation for CLI_VERSION. */
export const CLI_VERSION = '0.2.0';
const PKG_NAME = 'sovereign-time-billing';

/** Data contract for CliIo. */
export interface CliIo {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly facts: TerminalFacts;
  readonly isStderrTty: boolean;
  readonly now?: Date;
  readonly fetchImpl?: FetchLike;
  readonly openUrl?: (url: string) => void | Promise<void>;
  readonly readStdin?: () => Promise<string>;
}

const HELP_TEXT = [
  'sovereign-time-billing (stb) — Local-first CPA Time, WIP, Billing, Trust/IOLTA & AR Engine',
  '',
  'Usage: stb <command> [subcommand] [--data-dir <path>] [--json]',
  '',
  'Commands:',
  '  init [--entity-profile <path>]  Initialize a local time-billing data folder',
  '  profile <import|show>      Import or show shared entity-profile.json (EIN masked)',
  '  manifest                   Print sovereign.module.v1 bolt-in manifest',
  '  client <add|list|files|years|rollover|archive|verify-archive>  Clients and year-file YoY rollover',
  '  staff <add|list>           Manage staff members and billing/cost rates',
  '  engagement <add|list>      Manage engagements (tax, audit, advisory, bookkeeping)',
  '  timer <start|stop>         Start or stop a live staff timer',
  '  passive <start|stop>       Passive client-file focus capture (always lands as suggested)',
  '  interrupt <start|resume|heartbeat|recover>  1-click interrupt/resume & crash recovery',
  '  review <queue|reconcile|approve|carve|adjust|resolve|idle-resolve>  Review queue & integrity',
  '  code <add|list|archive>    Owner-configurable billing codes',
  '  preset <list|apply>        Cross-industry business presets (CPA, construction, etc.)',
  '  target <add|approve|list>  Phases, cost codes & change orders',
  '  workbench <benchmark|view|bill|hold|release|reallocate>  Owner WIP Billing Workbench',
  '  time <add|list>            Record or list manual time entries',
  '  expense <add|list>         Record or list billable/non-billable expenses',
  '  wip <summary|staff>        Unbilled WIP summary and staff utilization/realization',
  '  retainer <add|list|bill|status>  Recurring monthly/quarterly retainers & subscriptions',
  '  evergreen <add|list|scan|invoice|fulfill|requests>  Evergreen retainer replenishment',
  '  progress <budget|status>   Progress-billing budget vs actual realization',
  '  analytics [--as-of] [--csv|--html]  Utilization, realization, margin, WIP aging',
  '  invoice <create|batch|approve|list>  Single and batch engagement invoicing',
  '  payment record             Record invoice payment',
  '  aging [--as-of YYYY-MM-DD] Compute 30/60/90/120+ AR aging buckets',
  '  trust <deposit|transfer|balance|statement|reconcile>  IOLTA trust ledger & three-way recon',
  '  gl-export [--csv]          Export balanced double-entry GL journal entries',
  '  access <seat-add|assign|time|staff|metrics|wip|realization|request|approve|deny|requests|anomalies>  Staff isolation (--seat <id>)',
  '  ui [--host 127.0.0.1] [--port 4310] [--open|--no-open] [--entity-profile <path>]  Loopback-only Web UI',
  LICENSE_HELP,
  '  check-update [--changelog <path>|--manifest <path>]  Manual npm check or offline changelog delta',
  '  whats-new [--dismiss]      Dismissible first-launch What\'s New (non-vault state)',
  '  feedback                   Show GitHub feedback & issue tracker link',
  SUPPORT_INFO_HELP,
  BILLING_HELP,
].join('\n');

function emitAgeHint(io: CliIo, argv: readonly string[]): void {
  const hint = buildAgeHintLine({
    toolName: 'stb',
    version: CLI_VERSION,
    releaseDate: TOOL_RELEASE_DATE,
    now: io.now ?? new Date(),
    isStderrTty: io.isStderrTty,
    argv,
    env: io.facts.env,
  });
  if (hint !== null) io.stderr(`${hint}\n`);
}

function printOutput(io: CliIo, payload: unknown): void {
  if (typeof payload === 'string') {
    io.stdout(payload.endsWith('\n') ? payload : `${payload}\n`);
    return;
  }
  io.stdout(`${JSON.stringify(payload, null, 2)}\n`);
}

function formatError(err: unknown): string {
  if (err instanceof TimeBillingError) return redactEinTinText(`[${err.code}] ${err.message}`);
  if (err instanceof Error) return redactEinTinText(err.message);
  return redactEinTinText(String(err));
}

type MetaHandler = (args: ParsedCliArgs, io: CliIo) => Promise<number>;

const META_HANDLERS: ReadonlyMap<string, MetaHandler> = new Map([
  ['help', ( _args, io) => {
    io.stdout(`${HELP_TEXT}${showStarLinks(io.facts) ? STAR_LINKS_HELP : ''}\n`);
    return Promise.resolve(0);
  }],
  ['support-info', (args, io) => {
    io.stdout(`${renderSupportInfoFromParsed(args, 'n/a', io.facts.env)}
`);
    return Promise.resolve(0);
  }],
  ['billing', (args, io) => {
    io.stdout(`${renderBillingFromParsed(args, { appSlug: 'time-billing', taxPackVersion: 'n/a' }, io.facts.env)}\n`);
    return Promise.resolve(0);
  }],
  ['feedback', (_args, io) => {
    io.stdout(`Report issues or feature requests: ${ISSUES_URL}\n${showStarLinks(io.facts) ? STAR_LINKS_FEEDBACK : ''}`);
    return Promise.resolve(0);
  }],
  ['check-update', (args, io) => runCheckUpdateMeta(args, io, PKG_NAME, CLI_VERSION)],
  ['whats-new', (args, io) => Promise.resolve(runWhatsNewMeta(args, io, CLI_VERSION))],
  ['ui', async (args, io) => {
    const hooks = io.openUrl !== undefined ? { openUrl: io.openUrl } : {};
    io.stdout(`${await launchTimeBillingUi(args, hooks)}\n`);
    return 0;
  }],
  ['license', (args, io) => runLicenseCommand(args, {
    stdout: io.stdout,
    env: io.facts.env,
    ...(io.readStdin === undefined ? {} : { readStdin: io.readStdin }),
  })],
]);

function resolveMetaKey(cmd: string | undefined, args: ParsedCliArgs): string | null {
  if (cmd === undefined || args.bools.has('help')) return 'help';
  return META_HANDLERS.has(cmd) ? cmd : null;
}

function runDomainHandlers(cmd: string, args: ParsedCliArgs, baseDir: string): unknown {
  return runAccessCommand(cmd, args, baseDir)
    ?? enforceLegacyCliScope(cmd, args, baseDir)
    ?? runPracticeCommand(cmd, args, baseDir)
    ?? runCoreCommand(cmd, args, baseDir)
    ?? runBillingCommand(cmd, args, baseDir)
    ?? runHybridCommand(cmd, args, baseDir);
}

function dispatchDomainCommand(cmd: string, args: ParsedCliArgs, io: CliIo): number {
  const baseDir = args.flags.get('data-dir') ?? '.sovereign-time-billing';
  const result = runDomainHandlers(cmd, args, baseDir);
  if (result === null) {
    io.stderr(`Unknown command: ${cmd}. Run "stb --help" for usage.\n`);
    return 2;
  }
  printOutput(io, result);
  return 0;
}

/** Run the CLI with injected I/O (deterministic and testable). */
export async function runCli(argv: readonly string[], io: CliIo): Promise<number> {
  emitAgeHint(io, argv);
  try {
    const args = parseCliArgs(argv);
    if (args.bools.has('version')) {
      io.stdout(`${PKG_NAME} ${CLI_VERSION}\n`);
      return 0;
    }
    const cmd = args.positionals[0];
    const metaKey = resolveMetaKey(cmd, args);
    const metaFn = metaKey !== null ? META_HANDLERS.get(metaKey) : undefined;
    if (metaFn !== undefined) return await metaFn(args, io);
    return dispatchDomainCommand(cmd ?? '', args, io);
  } catch (err) {
    io.stderr(`Error: ${formatError(err)}\n`);
    return 1;
  }
}
