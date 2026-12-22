import { ProviderError, throwIfAborted } from '../../core/types.js';
import { log } from '../../log.js';
import type { AccessTokenSource } from '../gmail/client.js';

export interface ChatClientOptions {
  baseUrl: string;
  tokens: AccessTokenSource;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface GoogleErrorBody {
  error?: { status?: string; message?: string };
}

/** GET-only Chat API client. Pagination uses opaque page tokens, never provider URLs. */
export class ChatClient {
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: ChatClientOptions) {
    this.maxRetries = options.maxRetries ?? 6;
    this.baseDelayMs = options.baseDelayMs ?? 500;
    this.maxDelayMs = options.maxDelayMs ?? 30_000;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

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

  async get<T>(path: string, params: Record<string, string | number | undefined> = {}, signal?: AbortSignal): Promise<T | null> {
    const url = new URL(`/v1/${path}`, this.options.baseUrl);
    for (const [name, value] of Object.entries(params)) {
      if (value === undefined) continue;
      url.searchParams.set(name, String(value));
    }

    let refreshedAfter401 = false;
    for (let attempt = 0; ; attempt++) {
      throwIfAborted(signal);
      const token = await this.options.tokens.getAccessToken();
      // A refresh after a 401 may carry fewer scopes: recheck before retrying.
      if (refreshedAfter401) this.options.tokens.assertCapability?.('chat_read');
      const timeout = AbortSignal.timeout(60_000);
      let response: Response;
      try {
        response = await fetch(url, { headers: { authorization: `Bearer ${token}` }, signal: signal ? AbortSignal.any([timeout, signal]) : timeout });
      } catch {
        throwIfAborted(signal);
        if (attempt >= this.maxRetries) throw new ProviderError('upstream_error', 'Could not reach the chat provider.');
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

      let status: string | undefined;
      if (response.status === 403) {
        const body = (await response.json().catch(() => ({}))) as GoogleErrorBody;
        status = body.error?.status;
      } else {
        await response.body?.cancel();
      }

      if (response.status === 401) {
        if (refreshedAfter401) throw new ProviderError('auth_expired', 'Chat provider rejected the refreshed token.', 401);
        refreshedAfter401 = true;
        this.options.tokens.invalidate(token);
        attempt -= 1;
        continue;
      }
      if (response.status === 403 && status === 'PERMISSION_DENIED') {
        throw new ProviderError('scope_violation', 'Token lacks permission for this read.', 403);
      }
      const rateLimited = response.status === 429;
      if (rateLimited || response.status >= 500) {
        if (attempt >= this.maxRetries) {
          throw new ProviderError(rateLimited ? 'rate_limited' : 'upstream_error', 'Chat provider is rate limiting or unavailable; retry later.', response.status);
        }
        const delayMs = this.delayFor(attempt, response.headers.get('retry-after'));
        log.warn('chat.backoff', { status: response.status, attempt, delayMs });
        await this.pause(delayMs, signal);
        continue;
      }
      throw new ProviderError('upstream_error', 'Chat provider returned an error.', response.status);
    }
  }
}