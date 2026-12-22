import { ProviderError, throwIfAborted } from '../../core/types.js';
import { log } from '../../log.js';
import { BaseRefreshingTokenSource, type AccessTokenSource } from '../oauth.js';
import type { OAuthClientConfig } from '../../config.js';
import { assertMailReadScopes, refreshParams } from './oauth.js';

/** Outlook allows four concurrent requests per app and mailbox, and answers 429 past that. */
const MAILBOX_CONCURRENCY = 4;

export class MicrosoftTokenSource extends BaseRefreshingTokenSource {
  constructor(deps: {
    tokenUrl: string;
    client: OAuthClientConfig;
    getRefreshToken: () => string;
    onRotated: (refreshToken: string) => void;
    now?: () => number;
  }) {
    super({ ...deps, label: 'Microsoft', params: refreshParams(deps.client), assertScopes: assertMailReadScopes });
  }
}

export interface GraphClientOptions {
  baseUrl: string;
  tokens: AccessTokenSource;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface GraphErrorBody {
  error?: { code?: string };
}

interface GraphReply {
  status: number;
  retryAfter: string | null;
  bytes: Uint8Array;
}

function errorCode(bytes: Uint8Array): string | undefined {
  try {
    return (JSON.parse(Buffer.from(bytes).toString('utf8')) as GraphErrorBody).error?.code;
  } catch {
    return undefined;
  }
}

type QueryParams = Record<string, string | number | undefined>;

/** Thin GET-only REST client. Read-only by construction as well as by scope. */
export class GraphClient {
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly options: GraphClientOptions) {
    this.maxRetries = options.maxRetries ?? 6;
    this.baseDelayMs = options.baseDelayMs ?? 500;
    this.maxDelayMs = options.maxDelayMs ?? 30_000;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  private async acquire(): Promise<void> {
    if (this.active < MAILBOX_CONCURRENCY) {
      this.active += 1;
      return;
    }
    // The releasing request hands its slot straight over, so `active` stays put.
    await new Promise<void>((resolve) => this.waiting.push(resolve));
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.active -= 1;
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

  private async fetchOnce(url: URL, token: string, signal: AbortSignal | undefined): Promise<GraphReply> {
    await this.acquire();
    try {
      // The caller may have gone while this waited for a slot.
      throwIfAborted(signal);
      const timeout = AbortSignal.timeout(60_000);
      // ImmutableId: an id must survive the owner moving the message to another folder.
      const response = await fetch(url, {
        headers: { authorization: `Bearer ${token}`, prefer: 'IdType="ImmutableId"' },
        signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
      });
      // Read inside the slot: the mailbox limit counts a request until its body is done.
      return { status: response.status, retryAfter: response.headers.get('retry-after'), bytes: new Uint8Array(await response.arrayBuffer()) };
    } finally {
      this.release();
    }
  }

  private async request(path: string, params: QueryParams, signal: AbortSignal | undefined): Promise<Uint8Array | null> {
    const url = new URL(path ? `/v1.0/me/${path}` : '/v1.0/me', this.options.baseUrl);
    for (const [name, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(name, String(value));

    let refreshedAfter401 = false;
    for (let attempt = 0; ; attempt++) {
      throwIfAborted(signal);
      const token = await this.options.tokens.getAccessToken();
      let response: GraphReply;
      try {
        response = await this.fetchOnce(url, token, signal);
      } catch {
        throwIfAborted(signal);
        if (attempt >= this.maxRetries) throw new ProviderError('upstream_error', 'Could not reach the mail provider.');
        await this.pause(this.delayFor(attempt, null), signal);
        continue;
      }
      if (response.status >= 200 && response.status < 300) return response.bytes;
      if (response.status === 404) return null;
      if (response.status === 400) {
        // A well-formed-looking id Graph cannot decode is simply a message that does not exist.
        if (errorCode(response.bytes) === 'ErrorInvalidIdMalformed') return null;
      }
      if (response.status === 401) {
        if (refreshedAfter401) throw new ProviderError('auth_expired', 'Mail provider rejected the refreshed token.', 401);
        refreshedAfter401 = true;
        this.options.tokens.invalidate(token);
        attempt -= 1;
        continue;
      }
      if (response.status === 403) throw new ProviderError('scope_violation', 'Token lacks permission for this read.', 403);
      const rateLimited = response.status === 429;
      if (rateLimited || response.status >= 500) {
        if (attempt >= this.maxRetries) {
          throw new ProviderError(rateLimited ? 'rate_limited' : 'upstream_error', 'Mail provider is rate limiting or unavailable; retry later.', response.status);
        }
        const delayMs = this.delayFor(attempt, response.retryAfter);
        log.warn('graph.backoff', { status: response.status, attempt, delayMs });
        await this.pause(delayMs, signal);
        continue;
      }
      throw new ProviderError('upstream_error', 'Mail provider returned an error.', response.status);
    }
  }

  /** Returns parsed JSON, or null on 404. Upstream error bodies are never surfaced. */
  async get<T>(path: string, params: QueryParams = {}, signal?: AbortSignal): Promise<T | null> {
    const bytes = await this.request(path, params, signal);
    return bytes ? (JSON.parse(Buffer.from(bytes).toString('utf8')) as T) : null;
  }

  /** Raw bytes, or null on 404. Same request path as `get`, so also GET only. */
  getBytes(path: string, signal?: AbortSignal): Promise<Uint8Array | null> {
    return this.request(path, {}, signal);
  }
}
