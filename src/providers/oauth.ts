import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ProviderError } from '../core/types.js';

export interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
}

export interface FlowResult {
  refreshToken: string;
  accessToken: string;
  expiresIn: number;
  scopes: string[];
}

export interface PendingAuth {
  state: string;
  verifier: string;
  challenge: string;
}

export interface AccessTokenSource {
  getAccessToken(): Promise<string>;
  /** Discards the cached token after a 401. */
  invalidate(token: string): void;
}

/** What differs between providers in an authorization-code sign-in. */
export interface OAuthProfile {
  /** Shown to the owner, for example "Google". */
  label: string;
  /** Host in the loopback redirect. Must match the provider's client registration. */
  loopbackHost: string;
  authUrl(pending: PendingAuth, redirectUri: string, loginHint?: string): string;
  exchange(code: string, redirectUri: string, verifier: string): Promise<FlowResult>;
}

export interface LoopbackOptions {
  onAuthUrl: (url: string) => void;
  timeoutMs?: number;
}

export async function postToken(tokenUrl: string, params: Record<string, string>): Promise<{ status: number; body: TokenResponse }> {
  const response = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(30_000),
  });
  let body: TokenResponse = {};
  try {
    const reader = response.body?.getReader();
    const chunks: Uint8Array[] = []; let bytes = 0;
    if (reader) {
      while (true) {
        const part = await reader.read(); if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 65_536) { await reader.cancel(); throw new Error('Token response too large.'); }
        chunks.push(part.value);
      }
    }
    body = JSON.parse(Buffer.concat(chunks).toString()) as TokenResponse;
  } catch {
    // Non-JSON error page: the status alone decides.
  }
  return { status: response.status, body };
}

export function newPendingAuth(): PendingAuth {
  const verifier = randomBytes(48).toString('base64url');
  return {
    state: randomBytes(24).toString('base64url'),
    verifier,
    challenge: createHash('sha256').update(verifier).digest('base64url'),
  };
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

const EXPIRY_MARGIN_MS = 60_000;

/** Exchanges the stored refresh token for short-lived access tokens, one request at a time. */
export class BaseRefreshingTokenSource implements AccessTokenSource {
  private accessToken: string | null = null;
  private expiresAt = 0;
  private inFlight: Promise<string> | null = null;

  constructor(
    private readonly deps: {
      label: string;
      tokenUrl: string;
      /** Client identity plus anything else the provider wants on a refresh. */
      params: Record<string, string>;
      /** Throws unless the granted scopes are read-only. */
      assertScopes: (granted: string) => unknown;
      getRefreshToken: () => string;
      /** Providers may rotate the refresh token; the new one must be persisted. */
      onRotated: (refreshToken: string) => void;
      now?: () => number;
    },
  ) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  async getAccessToken(): Promise<string> {
    if (this.accessToken && this.now() < this.expiresAt - EXPIRY_MARGIN_MS) return this.accessToken;
    this.inFlight ??= this.refresh().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  invalidate(token: string): void {
    if (this.accessToken === token) this.accessToken = null;
  }

  private async refresh(): Promise<string> {
    const params = { grant_type: 'refresh_token', refresh_token: this.deps.getRefreshToken(), ...this.deps.params };
    const { status, body } = await postToken(this.deps.tokenUrl, params).catch(() => {
      throw new ProviderError('upstream_error', 'Could not reach the token endpoint.');
    });
    if (status === 400 && (body.error === 'invalid_grant' || body.error === 'interaction_required')) {
      throw new ProviderError('auth_expired', 'Mailbox authorisation expired or was revoked. The owner must run: mailroom mailbox add', status);
    }
    if (status === 429 || status >= 500) throw new ProviderError('rate_limited', `${this.deps.label} token endpoint is unavailable; retry shortly.`, status);
    if (status !== 200 || !body.access_token) throw new ProviderError('upstream_error', 'Token refresh failed.', status);
    this.deps.assertScopes(body.scope ?? '');
    if (body.refresh_token) this.deps.onRotated(body.refresh_token);
    this.accessToken = body.access_token;
    this.expiresAt = this.now() + (body.expires_in ?? 3600) * 1000;
    return body.access_token;
  }
}

async function bindLoopback(host: string, port: number): Promise<Server> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  return server;
}

function closeLoopback(servers: Server[]): void {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
}

/**
 * Binds `127.0.0.1` for IPv4 literals, or both `127.0.0.1` and `::1` on the
 * same port for `localhost` so browsers resolving `localhost` to IPv6 succeed.
 */
async function listenLoopback(loopbackHost: string): Promise<{ servers: Server[]; port: number }> {
  if (loopbackHost !== 'localhost') {
    const server = await bindLoopback(loopbackHost, 0);
    return { servers: [server], port: (server.address() as AddressInfo).port };
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const ipv4 = await bindLoopback('127.0.0.1', 0);
    const port = (ipv4.address() as AddressInfo).port;
    try {
      const ipv6 = await bindLoopback('::1', port);
      return { servers: [ipv4, ipv6], port };
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EAFNOSUPPORT' || code === 'EADDRNOTAVAIL') {
        return { servers: [ipv4], port };
      }
      closeLoopback([ipv4]);
      if (code !== 'EADDRINUSE' || attempt === 7) throw err;
    }
  }
  throw new Error('Could not bind a local callback port.');
}

/** Installed-app flow: a one-shot loopback listener, PKCE (S256) and a state check. */
export async function loopbackFlow(profile: OAuthProfile, options: LoopbackOptions): Promise<FlowResult> {
  const pending = newPendingAuth();
  const { servers, port } = await listenLoopback(profile.loopbackHost);
  const redirectUri = `http://${profile.loopbackHost}:${port}/callback`;

  try {
    const code = await new Promise<string>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`Timed out waiting for the ${profile.label} sign-in to finish.`));
      }, options.timeoutMs ?? 300_000);
      timer.unref();
      const onRequest = (req: IncomingMessage, res: ServerResponse): void => {
        const respond = (status: number, message: string): void => {
          res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' });
          res.end(message);
        };
        if (settled) {
          respond(409, 'Sign-in already completed. You can close this tab.');
          return;
        }
        let url: URL;
        try {
          url = new URL(req.url ?? '/', redirectUri);
        } catch {
          respond(400, 'Bad request.');
          return;
        }
        if (url.pathname !== '/callback') {
          respond(404, 'Not found.');
          return;
        }
        // Ignored, not fatal: any local process can reach this port, and must not
        // be able to abort the owner's sign-in by sending a junk callback.
        if (!safeEqual(url.searchParams.get('state') ?? '', pending.state)) {
          respond(400, 'State mismatch. Request ignored.');
          return;
        }
        const finish = (status: number, message: string): void => {
          settled = true;
          respond(status, message);
          clearTimeout(timer);
        };
        const authCode = url.searchParams.get('code');
        if (url.searchParams.has('error')) {
          finish(400, 'Sign-in was not completed. You can close this tab.');
          reject(new Error(`${profile.label} sign-in was refused or cancelled.`));
        } else if (!authCode) {
          finish(400, 'Missing authorization code.');
          reject(new Error(`${profile.label} callback had no authorization code.`));
        } else {
          finish(200, 'Mailbox authorised. You can close this tab.');
          resolve(authCode);
        }
      };
      for (const server of servers) server.on('request', onRequest);
      options.onAuthUrl(profile.authUrl(pending, redirectUri));
    });
    return await profile.exchange(code, redirectUri, pending.verifier);
  } finally {
    closeLoopback(servers);
  }
}

/** Takes the pasted redirect URL, or a bare code, and returns the authorization code. */
export function codeFromPastedInput(input: string, state: string, label = 'Provider'): string {
  const text = input.trim();
  if (!/^https?:\/\/|[?&]code=/i.test(text)) {
    if (!/^[\w./~-]{8,}$/.test(text)) throw new Error('That does not look like a redirect URL or an authorization code.');
    return text;
  }
  let params: URLSearchParams;
  try {
    params = new URL(text, 'http://127.0.0.1/').searchParams;
  } catch {
    throw new Error('Could not read that URL.');
  }
  if (!safeEqual(params.get('state') ?? '', state)) {
    throw new Error('OAuth state mismatch: that URL is not from this sign-in. Nothing was stored.');
  }
  if (params.has('error')) throw new Error(`${label} sign-in was refused or cancelled.`);
  const code = params.get('code');
  if (!code) throw new Error('That URL has no authorization code.');
  return code;
}

/**
 * For a server with no local browser. The redirect goes to a loopback port with
 * nothing listening, so the owner's browser shows a connection error and the
 * address bar holds the code. A pasted bare code skips the state check; PKCE
 * still ties it to this sign-in.
 */
export async function manualFlow(profile: OAuthProfile, options: { onAuthUrl: (url: string) => void; readInput: () => Promise<string> }): Promise<FlowResult> {
  const pending = newPendingAuth();
  const redirectUri = `http://${profile.loopbackHost}:${49152 + randomInt(16384)}/callback`;
  options.onAuthUrl(profile.authUrl(pending, redirectUri));
  const code = codeFromPastedInput(await options.readInput(), pending.state, profile.label);
  return profile.exchange(code, redirectUri, pending.verifier);
}
