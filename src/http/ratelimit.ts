/** In-memory token bucket per client. Resets on restart, which is fine for abuse control. */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; updated: number }>();
  private lastTime = -Infinity;

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Returns 0 if allowed by this bucket and any shared limit, otherwise the seconds to wait. */
  take(key: string, takeShared?: () => number): number {
    const time = Math.max(this.lastTime, this.now());
    this.lastTime = time;
    // Oldest successful takes come first. After a minute their buckets are full again.
    for (const [oldKey, bucket] of this.buckets) {
      if (time - bucket.updated < 60_000) break;
      this.buckets.delete(oldKey);
    }

    const bucket = this.buckets.get(key);
    const tokens = bucket
      ? Math.min(this.perMinute, bucket.tokens + ((time - bucket.updated) / 60_000) * this.perMinute)
      : this.perMinute;
    if (tokens < 1) return Math.ceil(((1 - tokens) / this.perMinute) * 60);
    const sharedRetry = takeShared?.() ?? 0;
    if (sharedRetry > 0) return sharedRetry;

    this.buckets.delete(key);
    this.buckets.set(key, { tokens: tokens - 1, updated: time });
    return 0;
  }
}
