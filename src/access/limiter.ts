// Counts failed attempts per key (an email or a network address) and blocks for a while after too many.
export class AttemptLimiter {
  private readonly entries = new Map<string, { count: number; first: number; blockedUntil: number }>();

  constructor(
    private readonly max = Number(process.env.LOGIN_MAX_ATTEMPTS ?? 5),
    private readonly windowMs = 15 * 60 * 1000,
    private readonly blockMs = 15 * 60 * 1000,
  ) {}

  assertAllowed(keys: string[], now = Date.now()) {
    for (const key of keys) {
      const entry = this.entries.get(key);
      if (entry && entry.blockedUntil > now) {
        const minutes = Math.ceil((entry.blockedUntil - now) / 60000);
        throw new Error(`Too many attempts. Try again in ${minutes} minutes.`);
      }
    }
  }

  fail(keys: string[], now = Date.now()) {
    for (const key of keys) {
      const entry = this.entries.get(key);
      if (!entry || now - entry.first > this.windowMs) {
        this.entries.set(key, { count: 1, first: now, blockedUntil: 0 });
        continue;
      }
      entry.count += 1;
      if (entry.count >= this.max) entry.blockedUntil = now + this.blockMs;
    }
    if (this.entries.size > 50000) this.sweep(now);
  }

  succeed(keys: string[]) {
    for (const key of keys) this.entries.delete(key);
  }

  private sweep(now: number) {
    for (const [key, entry] of this.entries) {
      if (entry.blockedUntil < now && now - entry.first > this.windowMs) this.entries.delete(key);
    }
  }
}
