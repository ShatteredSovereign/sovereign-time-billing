/**
 * Standalone local HTTP server bound strictly to 127.0.0.1 (zero telemetry, zero external calls).
 */
import { createServer, type Server } from 'node:http';
import { resolveLicensePublicKey } from '../support/license-public-key.ts';
import { resolveUiCompanyName } from '../support/entity-profile-apply.ts';
import { createCsrfToken } from './csrf.ts';
import { assertLoopbackHost, loopbackUiUrl } from './loopback-host.ts';
import { dispatchRequest, type ServerState } from './server-routes.ts';

/** Data contract for TimeBillingServerOptions. */
export interface TimeBillingServerOptions {
  readonly dataDir: string;
  readonly companyName?: string;
  readonly port?: number;
  readonly host?: string;
  readonly licensePublicKey?: string | null;
}

const SERVER_STATE = new WeakMap<Server, ServerState>();

function resolveUiPublicKey(options: TimeBillingServerOptions): string | null {
  if (options.licensePublicKey !== undefined) return options.licensePublicKey;
  return resolveLicensePublicKey();
}

function buildState(options: TimeBillingServerOptions): ServerState {
  return {
    dataDir: options.dataDir,
    companyName: resolveUiCompanyName(options.dataDir, options.companyName),
    csrfToken: createCsrfToken(),
    licensePublicKey: resolveUiPublicKey(options),
    origin: '',
  };
}

/** Create a standalone local HTTP server bound strictly to a loopback host. */
export function createTimeBillingServer(options: TimeBillingServerOptions): Server {
  const state = buildState(options);
  const server = createServer((req, res) => {
    dispatchRequest(req, res, state);
  });
  SERVER_STATE.set(server, state);
  return server;
}

function boundPort(server: Server, requestedPort: number): number {
  const addr = server.address();
  if (typeof addr === 'object' && addr !== null) return addr.port;
  return requestedPort;
}

function bindOrigin(server: Server, url: string): string {
  const state = SERVER_STATE.get(server);
  if (state === undefined) return '';
  state.origin = url;
  return state.csrfToken;
}

function finishListen(
  server: Server,
  host: string,
  requestedPort: number,
): { readonly server: Server; readonly url: string; readonly port: number; readonly host: string; readonly csrfToken: string } {
  const port = boundPort(server, requestedPort);
  const url = loopbackUiUrl(host, port);
  return { server, url, port, host, csrfToken: bindOrigin(server, url) };
}

function listenOnHost(
  server: Server,
  host: string,
  requestedPort: number,
): Promise<{ readonly server: Server; readonly url: string; readonly port: number; readonly host: string; readonly csrfToken: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    server.once('error', rejectPromise);
    server.listen(requestedPort, host, () => {
      resolvePromise(finishListen(server, host, requestedPort));
    });
  });
}

/** Start the local server on a loopback host and return its bound URL and Server handle. */
export async function startTimeBillingServer(
  options: TimeBillingServerOptions,
): Promise<{ readonly server: Server; readonly url: string; readonly port: number; readonly host: string; readonly csrfToken: string }> {
  const host = assertLoopbackHost(options.host ?? '127.0.0.1');
  return listenOnHost(createTimeBillingServer(options), host, options.port ?? 0);
}
