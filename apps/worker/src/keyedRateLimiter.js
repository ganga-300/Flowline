/**
 * Rate limits per key instead of one limit for everybody. Slack allows about one message per
 * second *per channel*; one shared bucket for all users and workspaces made every Slack step in
 * the process wait in a single line (docs/28-capacity-baseline.md measured 0.9 runs/s).
 *
 * Each key (e.g. "slack:<connection>:<channel>") gets its own token bucket. Buckets idle for
 * IDLE_MS are dropped so memory stays bounded. Limits are per worker process; across processes
 * the app's own 429 + Retry-After response is honoured by the retry logic (recovery.js).
 */
const TokenBucket = require("./rateLimiter");

const IDLE_MS = 10 * 60 * 1000;
const MAX_KEYS = 50_000;

class KeyedRateLimiter {
  /** capacity: burst size; refillPerSecond: sustained rate per key. */
  constructor({ capacity, refillPerSecond, now = Date.now }) {
    this.capacity = capacity;
    this.refillPerSecond = refillPerSecond;
    this.now = now;
    this.buckets = new Map(); // key -> { bucket, lastUsed }
  }

  /** Waits until `key` may make one more request. */
  async take(key) {
    let entry = this.buckets.get(key);
    if (!entry) {
      if (this.buckets.size >= MAX_KEYS) this.prune(true);
      entry = { bucket: new TokenBucket(this.capacity, this.refillPerSecond) };
      this.buckets.set(key, entry);
    }
    entry.lastUsed = this.now();
    await entry.bucket.consume();
  }

  /** Drops buckets not used for IDLE_MS (or, when full, the oldest half). */
  prune(force = false) {
    const cutoff = this.now() - IDLE_MS;
    for (const [key, entry] of this.buckets) if (entry.lastUsed < cutoff) this.buckets.delete(key);
    if (force && this.buckets.size >= MAX_KEYS) {
      const oldest = [...this.buckets.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed).slice(0, Math.floor(MAX_KEYS / 2));
      for (const [key] of oldest) this.buckets.delete(key);
    }
  }

  get size() {
    return this.buckets.size;
  }
}

// Slack: ~1 message per second per channel (DM: per recipient), with a short burst.
const slackMessages = new KeyedRateLimiter({ capacity: 3, refillPerSecond: 1 });
// Discord: 5 messages per 2 seconds per webhook.
const discordMessages = new KeyedRateLimiter({ capacity: 5, refillPerSecond: 2 });
// Custom HTTP requests: per destination host, generous but bounded.
const httpRequests = new KeyedRateLimiter({ capacity: 20, refillPerSecond: 10 });
setInterval(() => { slackMessages.prune(); discordMessages.prune(); httpRequests.prune(); }, IDLE_MS).unref?.();

/** The rate-limit key for a URL: its host ("http:api.example.com"), or "http:other". */
function hostKey(url) {
  try {
    return `http:${new URL(url).host}`;
  } catch {
    return "http:other"; // still a template, or not a URL (the request itself will say why)
  }
}

/** Milliseconds from a Retry-After header (seconds), or undefined. */
function retryAfterMs(res) {
  const seconds = Number(res?.headers?.get?.("retry-after"));
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined;
}

module.exports = { KeyedRateLimiter, slackMessages, discordMessages, httpRequests, hostKey, retryAfterMs };
