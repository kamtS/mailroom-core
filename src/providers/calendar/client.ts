import { ProviderError, throwIfAborted } from '../../core/types.js';
import { log } from '../../log.js';
import type { AccessTokenSource } from '../gmail/client.js';

export interface CalendarClientOptions {
  baseUrl: string;
  tokens: AccessTokenSource;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface GoogleErrorBody {
  error?: { status?: string; message?: string; errors?: { reason?: string }[] };
}

/**
 * Read-only Calendar API client. Pagination uses opaque page tokens, never provider URLs.
 * The only non-GET call is freeBusy, a query that changes nothing.
 */
export class CalendarClient {
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly options: CalendarClientOptions) {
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

  async get<T>(path: string, params: Record<string, string | number | boolean | undefined> = {}, signal?: AbortSignal): Promise<T | null> {
    return this.send<T>(path, params, undefined, signal);
  }

  /** The freeBusy query. Read-only despite the POST; no other path is accepted. */
  async queryFreeBusy<T>(body: object, signal?: AbortSignal): Promise<T | null> {
    return this.send<T>('freeBusy', {}, body, signal);
  }

  private async send<T>(path: string, params: Record<string, string | number | boolean | undefined>, body: object | undefined, signal: AbortSignal | undefined): Promise<T | null> {
    const url = new URL(`/calendar/v3/${path}`, this.options.baseUrl);
    for (const [name, value] of Object.entries(params)) {
      if (value === undefined) continue;
      url.searchParams.set(name, String(value));
    }

    let refreshedAfter401 = false;
    for (let attempt = 0; ; attempt++) {
      throwIfAborted(signal);
      const token = await this.options.tokens.getAccessToken();
      // Verified scope is rechecked on every attempt: a 401 refresh or a retry may follow a downscoped token.
      if (!this.options.tokens.assertCapability) throw new ProviderError('unsupported', 'Calendar read is unavailable for this mailbox.');
      this.options.tokens.assertCapability('calendar_read');
      const timeout = AbortSignal.timeout(60_000);
      let response: Response;
      try {
        response = await fetch(url, {
          method: body === undefined ? 'GET' : 'POST',
          headers: body === undefined ? { authorization: `Bearer ${token}` } : { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
        });
      } catch {
        throwIfAborted(signal);
        if (attempt >= this.maxRetries) throw new ProviderError('upstream_error', 'Could not reach the calendar provider.');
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
      let quota = false;
      if (response.status === 403) {
        const errorBody = (await response.json().catch(() => ({}))) as GoogleErrorBody;
        status = errorBody.error?.status;
        // Calendar reports quota exhaustion as 403 with a reason, not as 429.
        quota = (errorBody.error?.errors ?? []).some((item) => item.reason === 'rateLimitExceeded' || item.reason === 'userRateLimitExceeded');
      } else {
        await response.body?.cancel();
      }

      if (response.status === 401) {
        if (refreshedAfter401) throw new ProviderError('auth_expired', 'Calendar provider rejected the refreshed token.', 401);
        refreshedAfter401 = true;
        this.options.tokens.invalidate(token);
        attempt -= 1;
        continue;
      }
      if (response.status === 403 && !quota && status === 'PERMISSION_DENIED') {
        throw new ProviderError('scope_violation', 'Token lacks permission for this read.', 403);
      }
      const rateLimited = response.status === 429 || quota;
      if (rateLimited || response.status >= 500) {
        if (attempt >= this.maxRetries) {
          throw new ProviderError(rateLimited ? 'rate_limited' : 'upstream_error', 'Calendar provider is rate limiting or unavailable; retry later.', response.status);
        }
        const delayMs = this.delayFor(attempt, response.headers.get('retry-after'));
        log.warn('calendar.backoff', { status: response.status, attempt, delayMs });
        await this.pause(delayMs, signal);
        continue;
      }
      throw new ProviderError('upstream_error', 'Calendar provider returned an error.', response.status);
    }
  }
}