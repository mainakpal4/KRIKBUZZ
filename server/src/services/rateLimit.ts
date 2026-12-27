/** Sliding-window per-user rate limiter (default: 5 messages per 10 seconds). */
export class UserRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly hitsByUser = new Map<string, number[]>();

  constructor(maxRequests = 5, windowMs = 10_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  /** Records a request if under limit; returns allowed=false when exceeded. */
  check(userId: string, now = Date.now()): { allowed: boolean; retryAfterMs: number } {
    const cutoff = now - this.windowMs;
    const recent = (this.hitsByUser.get(userId) ?? []).filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      this.hitsByUser.set(userId, recent);
      const oldest = recent[0];
      return { allowed: false, retryAfterMs: Math.max(0, oldest + this.windowMs - now) };
    }

    recent.push(now);
    this.hitsByUser.set(userId, recent);
    return { allowed: true, retryAfterMs: 0 };
  }
}
