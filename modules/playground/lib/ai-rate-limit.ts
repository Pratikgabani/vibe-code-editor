export const DEFAULT_BASE_BACKOFF_MS = 3_000;
export const MIN_COOLDOWN_MS = 1_000;
export const MAX_COOLDOWN_MS = 120_000;

/**
 * Parses an HTTP Retry-After header (either delta-seconds or HTTP-date) into milliseconds.
 * Returns null if absent or invalid.
 */
export function parseRetryAfterMs(
  headerValue: string | null | undefined,
  nowMs: number = Date.now()
): number | null {
  if (!headerValue) return null;
  const trimmed = headerValue.trim();
  if (!trimmed) return null;

  // Delta-seconds format (non-negative finite number)
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds < 0) return null;
    const ms = Math.ceil(seconds * 1000);
    return Math.max(MIN_COOLDOWN_MS, Math.min(MAX_COOLDOWN_MS, ms));
  }

  // HTTP-date format
  const targetTimestamp = Date.parse(trimmed);
  if (!Number.isFinite(targetTimestamp)) {
    return null;
  }

  const deltaMs = targetTimestamp - nowMs;
  if (deltaMs <= 0) {
    return MIN_COOLDOWN_MS;
  }
  return Math.max(MIN_COOLDOWN_MS, Math.min(MAX_COOLDOWN_MS, deltaMs));
}

export interface CooldownTracker {
  isInCooldown: (nowMs?: number) => boolean;
  getRemainingMs: (nowMs?: number) => number;
  getCooldownUntil: (nowMs?: number) => number | null;
  recordRateLimit: (
    options?: { retryAfterHeader?: string | null; retryAfterMs?: number | null },
    nowMs?: number
  ) => number;
  recordSuccess: () => void;
  reset: () => void;
}

/**
 * Isolated cooldown state tracker.
 * Used independently on the client hook and per-process on the API route
 * (note: module-level server usage protects only a single Node server process, not a distributed cluster).
 */
export function createCooldownTracker(): CooldownTracker {
  let cooldownUntilMs = 0;
  let consecutive429 = 0;
  let lastEpochEndMs = 0;

  const getRemainingMs = (nowMs: number = Date.now()): number => {
    if (cooldownUntilMs <= nowMs) {
      return 0;
    }
    return cooldownUntilMs - nowMs;
  };

  const isInCooldown = (nowMs: number = Date.now()): boolean => {
    return getRemainingMs(nowMs) > 0;
  };

  const getCooldownUntil = (nowMs: number = Date.now()): number | null => {
    return cooldownUntilMs > nowMs ? cooldownUntilMs : null;
  };

  const recordRateLimit = (
    options: { retryAfterHeader?: string | null; retryAfterMs?: number | null } = {},
    nowMs: number = Date.now()
  ): number => {
    // Only advance backoff exponent once per active cooldown window so concurrent 429s
    // from an earlier burst do not amplify the exponential delay disproportionately.
    if (nowMs >= lastEpochEndMs) {
      consecutive429 += 1;
    }

    let delayMs: number | null = null;
    if (
      typeof options.retryAfterMs === "number" &&
      Number.isFinite(options.retryAfterMs) &&
      options.retryAfterMs > 0
    ) {
      delayMs = Math.max(MIN_COOLDOWN_MS, Math.min(MAX_COOLDOWN_MS, options.retryAfterMs));
    } else {
      delayMs = parseRetryAfterMs(options.retryAfterHeader, nowMs);
    }

    if (delayMs === null) {
      delayMs = Math.min(
        MAX_COOLDOWN_MS,
        DEFAULT_BASE_BACKOFF_MS * Math.pow(2, Math.max(0, consecutive429 - 1))
      );
    }

    const nextUntil = nowMs + delayMs;
    cooldownUntilMs = Math.max(cooldownUntilMs, nextUntil);
    lastEpochEndMs = cooldownUntilMs;

    return cooldownUntilMs - nowMs;
  };

  const recordSuccess = () => {
    consecutive429 = 0;
    cooldownUntilMs = 0;
    lastEpochEndMs = 0;
  };

  const reset = () => {
    consecutive429 = 0;
    cooldownUntilMs = 0;
    lastEpochEndMs = 0;
  };

  return {
    isInCooldown,
    getRemainingMs,
    getCooldownUntil,
    recordRateLimit,
    recordSuccess,
    reset,
  };
}

export interface ContentChangeItem {
  rangeLength: number;
  text: string;
}

export interface TriggerDecision {
  shouldTrigger: boolean;
  delayMs: number;
  reason:
    | "empty-changes"
    | "insertion"
    | "deletion-incomplete-expression"
    | "pure-deletion-suppressed";
}

export const INSERTION_DEBOUNCE_MS = 600;
export const DELETION_PAUSE_DEBOUNCE_MS = 850;

const INCOMPLETE_EXPRESSION_RE =
  /(?:[=({[:,]\s*|\.|=>\s*|\b(?:return|const|let|var|await|typeof|new|case|throw)\s+)$/;

/**
 * Decides whether a Monaco model content change should schedule an automatic AI completion
 * request. Suppresses pure deletion runs unless cursor pauses after an incomplete expression.
 */
export function evaluateEditCompletionTrigger(
  changes: readonly ContentChangeItem[],
  lineBeforeCursor: string
): TriggerDecision {
  if (!changes || changes.length === 0) {
    return {
      shouldTrigger: false,
      delayMs: 0,
      reason: "empty-changes",
    };
  }

  const hasInsertions = changes.some((c) => c.text.length > 0);
  const isPureDeletion =
    !hasInsertions && changes.every((c) => c.text.length === 0 && c.rangeLength > 0);

  if (isPureDeletion) {
    if (INCOMPLETE_EXPRESSION_RE.test(lineBeforeCursor)) {
      return {
        shouldTrigger: true,
        delayMs: DELETION_PAUSE_DEBOUNCE_MS,
        reason: "deletion-incomplete-expression",
      };
    }
    return {
      shouldTrigger: false,
      delayMs: 0,
      reason: "pure-deletion-suppressed",
    };
  }

  return {
    shouldTrigger: true,
    delayMs: INSERTION_DEBOUNCE_MS,
    reason: "insertion",
  };
}
