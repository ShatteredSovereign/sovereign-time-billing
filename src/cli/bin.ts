#!/usr/bin/env node
/**
 * Executable CLI wrapper for sovereign-time-billing (stb).
 */
import { runCli } from './main.ts';

const exitCode = await runCli(process.argv.slice(2), {
  stdout: (t) => { process.stdout.write(t); },
  stderr: (t) => { process.stderr.write(t); },
  facts: {
    stdoutIsTty: process.stdout.isTTY ? true : false,
    stdinIsTty: process.stdin.isTTY ? true : false,
    env: process.env,
    argv: process.argv.slice(2),
  },
  isStderrTty: process.stderr.isTTY ? true : false,
});
process.exitCode = exitCode;
