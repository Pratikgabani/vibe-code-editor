import { createCooldownTracker } from "@/modules/playground/lib/ai-rate-limit";

/**
 * Shared provider-wide cooldown tracker protecting the server's GROQ_API_KEY
 * against repeated bursts when Groq returns HTTP 429 + Retry-After.
 * Shared across /api/code-completion and /api/ai-chat.
 *
 * NOTE: Process-local in-memory state — protects only a single Node server process
 * and does not coordinate rate limits across distributed/multi-instance workers.
 */
export const serverGroqCooldownTracker = createCooldownTracker();

export interface UserThrottleOptions {
  maxRequests?: number;
  windowMs?: number;
  maxTrackedUsers?: number;
}

export type UserThrottleDecision =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterMs: number };

/**
 * Creates a process-local per-authenticated-user sliding-window request throttler.
 * Deliberately separate from provider-wide 429 cooldown so one user hitting local
 * throttling does not trigger a global Groq cooldown for other users.
 *
 * NOTE: Process-local in-memory state (no Redis/external store).
 */
export function createUserRequestThrottler(options: UserThrottleOptions = {}) {
  const maxRequests = options.maxRequests ?? 15;
  const windowMs = options.windowMs ?? 60_000;
  const maxTrackedUsers = options.maxTrackedUsers ?? 1_000;

  const userBuckets = new Map<string, number[]>();

  const checkAndRecord = (
    userId: string,
    nowMs: number = Date.now()
  ): UserThrottleDecision => {
    const key = userId.trim();
    if (!key) {
      return { allowed: false, retryAfterMs: windowMs };
    }

    const cutoff = nowMs - windowMs;
    const existing = userBuckets.get(key) ?? [];
    const activeTimestamps = existing.filter((ts) => ts > cutoff);

    if (activeTimestamps.length >= maxRequests) {
      // Refresh LRU position while keeping oldest active timestamp to compute Retry-After
      userBuckets.delete(key);
      userBuckets.set(key, activeTimestamps);
      const oldestTs = activeTimestamps[0] ?? nowMs;
      const retryAfterMs = Math.max(1_000, oldestTs + windowMs - nowMs);
      return { allowed: false, retryAfterMs };
    }

    activeTimestamps.push(nowMs);
    userBuckets.delete(key);
    userBuckets.set(key, activeTimestamps);

    while (userBuckets.size > maxTrackedUsers) {
      const oldestKey = userBuckets.keys().next().value;
      if (oldestKey === undefined) break;
      userBuckets.delete(oldestKey);
    }

    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - activeTimestamps.length),
    };
  };

  const reset = () => {
    userBuckets.clear();
  };

  return {
    checkAndRecord,
    reset,
  };
}

/**
 * Default per-user request throttler for POST /api/ai-chat (15 requests / 60s per user, process-local).
 */
export const chatUserRequestThrottler = createUserRequestThrottler({
  maxRequests: 15,
  windowMs: 60_000,
  maxTrackedUsers: 1_000,
});
