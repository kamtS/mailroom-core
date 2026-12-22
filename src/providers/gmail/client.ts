import type { OAuthClientConfig } from '../../config.js';
import { ProviderError, throwIfAborted } from '../../core/types.js';
import { log } from '../../log.js';
import { postToken } from './oauth.js';
import { GMAIL_READONLY_SCOPE, capabilitiesForScopes, validateScopes } from './scopes.js';
import type { Capability } from '../../core/capabilities.js';
import type { BeforeWrite } from '../../core/types.js';

export interface AccessTokenSource {
  getAccessToken(): Promise<string>;
  /** Discards the cached token after a 401. */
  invalidate(token: string): void;
  assertCapability?(capability: Capability): void;
}

const EXPIRY_MARGIN_MS = 60_000;

/** Exchanges the stored refresh token for short-lived access tokens, one request at a time. */
export class RefreshingTokenSource implements AccessTokenSource {
  private accessToken: string | null = null;
  private expiresAt = 0;
  private inFlight: Promise<string> | null = null;
  private scopes: string[] = [];

  constructor(
    private readonly deps: {
      tokenUrl: string;
      client: OAuthClientConfig;
      getRefreshToken: () => string;
      /** Google may rotate the refresh token; the new one must be persisted. */
      onRotated: (refreshToken: string) => void;
      now?: () => number;
      expectedScopes?: () => string[];
      onScopes?: (scopes: string[]) => void;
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

  assertCapability(capability: Capability): void {
    if (!capabilitiesForScopes(this.scopes).includes(capability)) throw new ProviderError('scope_violation', 'Provider consent does not support this operation.');
  }

  private async refresh(): Promise<string> {
    const params = {
      grant_type: 'refresh_token',
      refresh_token: this.deps.getRefreshToken(),
      client_id: this.deps.client.clientId,
      client_secret: this.deps.client.clientSecret,
    };
    const { status, body } = await postToken(this.deps.tokenUrl, params).catch(() => {
      throw new ProviderError('upstream_error', 'Could not reach the token endpoint.');
    });
    if (status === 400 && body.error === 'invalid_grant') {
      throw new ProviderError('auth_expired', 'Mailbox authorisation expired or was revoked. The owner must run: mailroom mailbox add', status);
    }
    if (status === 429 || status >= 500) throw new ProviderError('rate_limited', 'Google token endpoint is unavailable; retry shortly.', status);
    if (status !== 200 || !body.access_token) throw new ProviderError('upstream_error', 'Token refresh failed.', status);
    this.scopes = validateScopes(body.scope ?? '', this.deps.expectedScopes?.() ?? [GMAIL_READONLY_SCOPE]);
    this.deps.onScopes?.(this.scopes);
    if (body.refresh_token) this.deps.onRotated(body.refresh_token);
    this.accessToken = body.access_token;
    this.expiresAt = this.now() + (body.expires_in ?? 3600) * 1000;
    return body.access_token;
  }
}

export interface GmailClientOptions {
  baseUrl: string;
  tokens: AccessTokenSource;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface GoogleErrorBody {
  error?: { errors?: { reason?: string }[]; status?: string };
}

const RATE_LIMIT_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded']);

/** Reads use bounded retry. Writes use a separate, single-attempt path. */
export class GmailClient {
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: GmailClientOptions) {
    this.maxRetries = options.maxRetries ?? 6;
    this.baseDelayMs = options.baseDelayMs ?? 500;
    this.maxDelayMs = options.maxDelayMs ?? 30_000;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** No retry, including 401: a remote side effect may already have happened. */
  async write(path: 'drafts' | 'messages/send' | `messages/${string}/modify`, capability: Capability, body: object, beforeEffect: BeforeWrite): Promise<void> {
    const token = await this.options.tokens.getAccessToken();
    if (!this.options.tokens.assertCapability) throw new ProviderError('unsupported', 'Provider write capability is unavailable.');
    this.options.tokens.assertCapability(capability);
    beforeEffect(); // synchronous fresh authority check + durable intent, immediately before fetch
    let response: Response;
    try {
      response = await fetch(new URL(`/gmail/v1/users/me/${path}`, this.options.baseUrl), {
        method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(60_000),
      });
    } catch { throw new ProviderError('uncertain', 'Remote completion is unknown. Do not resend; reconcile with the owner.'); }
    await response.body?.cancel();
    if (!response.ok) {
      if (response.status === 401) this.options.tokens.invalidate(token);
      // Conservatively ambiguous even if a provider rejection probably preceded the effect.
      throw new ProviderError('uncertain', 'Remote completion is unknown. Do not resend; reconcile with the owner.', response.status);
    }
  }

  /** A backoff must not outlive the caller: retries can sleep for half a minute. */
  private async pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
    if (!signal) return this.sleep(ms);
    let onAbort = (): void => undefined;
    const aborted = new Promise<void>((resolve) => {
      onAbort = resolve;
      signal.addEventListener('abort', onAbort, { once: true });
    });
    await Promise.race([this.sleep(ms), aborted]);
    signal.removeEventListener('abort', onAbort);
    throwIfAborted(signal);
  }

  private delayFor(attempt: number, retryAfter: string | null): number {
    const seconds = retryAfter === null ? Number.NaN : Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, this.maxDelayMs);
    const ceiling = Math.min(this.baseDelayMs * 2 ** attempt, this.maxDelayMs);
    return ceiling / 2 + Math.random() * (ceiling / 2);
  }

  /** Returns parsed JSON, or null on 404. Upstream error bodies are never surfaced. */
  async get<T>(path: string, params: Record<string, string | string[] | number | undefined> = {}, signal?: AbortSignal): Promise<T | null> {
    const url = new URL(`/gmail/v1/users/me/${path}`, this.options.baseUrl);
    for (const [name, value] of Object.entries(params)) {
      if (value === undefined) continue;
      for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(name, String(item));
    }

    let refreshedAfter401 = false;
    for (let attempt = 0; ; attempt++) {
      throwIfAborted(signal);
      const token = await this.options.tokens.getAccessToken();
      const timeout = AbortSignal.timeout(60_000);
      let response: Response;
      try {
        response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
      } catch {
        throwIfAborted(signal);
        if (attempt >= this.maxRetries) throw new ProviderError('upstream_error', 'Could not reach the mail provider.');
        await this.pause(this.delayFor(attempt, null), signal);
        continue;
      }
      if (response.ok) {
        try {
          return (await response.json()) as T;
        } catch (err) {
          throwIfAborted(signal);
          throw err;
        }
      }
      if (response.status === 404) {
        await response.body?.cancel();
        return null;
      }

      let reason: string | undefined;
      if (response.status === 403) {
        const body = (await response.json().catch(() => ({}))) as GoogleErrorBody;
        reason = body.error?.errors?.[0]?.reason;
      } else {
        await response.body?.cancel();
      }

      if (response.status === 401) {
        if (refreshedAfter401) throw new ProviderError('auth_expired', 'Mail provider rejected the refreshed token.', 401);
        refreshedAfter401 = true;
        this.options.tokens.invalidate(token);
        attempt -= 1;
        continue;
      }
      if (response.status === 403 && reason === 'insufficientPermissions') {
        throw new ProviderError('scope_violation', 'Token lacks permission for this read.', 403);
      }
      const quotaDenied = response.status === 403 && reason !== undefined && RATE_LIMIT_REASONS.has(reason);
      const rateLimited = response.status === 429 || quotaDenied;
      if (rateLimited || response.status >= 500) {
        // A 403 quota error is the per-minute user budget. It does not clear
        // inside a call that already has a deadline, and sleeping out the
        // minute holds inbox_report past the client timeout. One short retry
        // absorbs a single blip; the next denial ends the call.
        if (quotaDenied && signal && attempt >= 1) {
          log.warn('gmail.backoff', { status: response.status, attempt, delayMs: 0, reason });
          throw new ProviderError('rate_limited', 'Mail provider is rate limiting or unavailable; retry later.', response.status);
        }
        if (attempt >= this.maxRetries) {
          throw new ProviderError(rateLimited ? 'rate_limited' : 'upstream_error', 'Mail provider is rate limiting or unavailable; retry later.', response.status);
        }
        const delayMs = this.delayFor(attempt, response.headers.get('retry-after'));
        // Only a known reason: anything else in the body stays out of the logs.
        log.warn('gmail.backoff', { status: response.status, attempt, delayMs, reason: rateLimited && reason !== undefined ? reason : undefined });
        await this.pause(delayMs, signal);
        continue;
      }
      throw new ProviderError('upstream_error', 'Mail provider returned an error.', response.status);
    }
  }
}
