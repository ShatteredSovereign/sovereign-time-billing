/**
 * Loopback-only host, port, and URL checks for the local Web UI.
 */
import { fail } from '../core/index.ts';

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);
const LOCALHOST_ALIAS = 'localhost';
const IPV4_LOOPBACK = '127.0.0.1';
const IPV6_LOOPBACK = '::1';
const MAX_TCP_PORT = 65535;
const DEFAULT_UI_PORT = 4310;

/** Fail closed unless host is a loopback address. localhost maps to 127.0.0.1. */
export function assertLoopbackHost(host: string): string {
  const trimmed = host.trim().toLowerCase();
  if (LOOPBACK_HOSTS.has(trimmed)) return trimmed === LOCALHOST_ALIAS ? IPV4_LOOPBACK : trimmed;
  fail('INVALID_INPUT', `UI host must be loopback-only (127.0.0.1); refused "${host}"`);
}

/** Build the loopback UI URL for a bound host and port. */
export function loopbackUiUrl(host: string, port: number): string {
  return host === IPV6_LOOPBACK ? `http://[${IPV6_LOOPBACK}]:${String(port)}` : `http://${host}:${String(port)}`;
}

/** Parse a TCP port; empty input uses the default UI port. */
export function parseUiPort(raw: string | undefined): number {
  const text = raw === undefined || raw.trim() === '' ? String(DEFAULT_UI_PORT) : raw;
  const port = Number(text);
  if (!Number.isInteger(port) || port < 0 || port > MAX_TCP_PORT) {
    fail('INVALID_INPUT', `stb ui --port must be an integer 0-65535; got "${text}"`);
  }
  return port;
}

/** True when a URL is an http loopback address the UI may open. */
export function isLoopbackUiUrl(url: string): boolean {
  return url.startsWith('http://127.0.0.1:') || url.startsWith('http://[::1]:');
}

/** Fail closed unless the URL is a loopback UI address. */
export function assertLoopbackUiUrl(url: string): void {
  if (isLoopbackUiUrl(url)) return;
  fail('INVALID_INPUT', 'Refusing to open a non-loopback UI URL');
}

/** Resolve CLI host/port flags to a loopback bind target. */
export function resolveUiBind(hostRaw: string | undefined, portRaw: string | undefined): {
  readonly host: string;
  readonly port: number;
} {
  return {
    host: assertLoopbackHost(hostRaw ?? IPV4_LOOPBACK),
    port: parseUiPort(portRaw),
  };
}
