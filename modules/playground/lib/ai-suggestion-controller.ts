import {
  buildCompletionCacheKey,
  createCompletionLRUCache,
  extractCompletionContextWindow,
} from "./ai-cache";
import { createCooldownTracker } from "./ai-rate-limit";

export type AIErrorKind =
  | "rate-limit"
  | "config"
  | "auth"
  | "validation"
  | "network"
  | "server";

export interface AISuggestionStatePatch {
  suggestion?: string | null;
  position?: { line: number; column: number } | null;
  isLoading?: boolean;
  error?: string | null;
  errorKind?: AIErrorKind | null;
  cooldownUntil?: number | null;
}

export interface RequestCompletionInput {
  playgroundId: string;
  filePath: string;
  fileName?: string;
  language: string;
  fileContent: string;
  cursorLine1Based: number;
  cursorColumn1Based: number;
  suggestionType: string;
  isEnabled: boolean;
  onStatePatch: (patch: AISuggestionStatePatch) => void;
}

export interface RequestCompletionOutcome {
  status:
    | "skipped"
    | "cache-hit"
    | "deduplicated"
    | "cooldown-blocked"
    | "completed"
    | "empty"
    | "aborted"
    | "error";
  suggestion?: string | null;
  cooldownUntil?: number | null;
}

export function createAISuggestionController(options?: {
  nowFn?: () => number;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}) {
  const nowFn = options?.nowFn ?? (() => Date.now());
  const fetchFn = options?.fetchFn ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const timeoutMs = options?.timeoutMs ?? 16_000;

  const cache = createCompletionLRUCache();
  const cooldown = createCooldownTracker();

  let abortController: AbortController | null = null;
  let inFlightKey: string | null = null;
  let requestSeq = 0;
  let activePlaygroundId = "";
  let activeFilePath = "";

  const setActiveContext = (playgroundId: string, filePath?: string) => {
    const projectChanged = playgroundId !== activePlaygroundId;
    activePlaygroundId = playgroundId;
    if (typeof filePath === "string") {
      activeFilePath = filePath;
    }
    return projectChanged;
  };

  const cancelInFlight = (invalidateSeq = true) => {
    if (invalidateSeq) {
      requestSeq += 1;
    }
    abortController?.abort();
    abortController = null;
    inFlightKey = null;
  };

  const resetForProject = (playgroundId: string) => {
    activePlaygroundId = playgroundId;
    activeFilePath = "";
    cancelInFlight(true);
  };

  const requestCompletion = async (
    input: RequestCompletionInput
  ): Promise<RequestCompletionOutcome> => {
    if (!input.isEnabled) {
      return { status: "skipped" };
    }

    const {
      playgroundId,
      filePath,
      fileName,
      language,
      fileContent,
      cursorLine1Based,
      cursorColumn1Based,
      suggestionType,
      onStatePatch,
    } = input;

    activePlaygroundId = playgroundId;
    activeFilePath = filePath;

    const monacoPosition = {
      line: Math.max(1, Math.floor(cursorLine1Based)),
      column: Math.max(1, Math.floor(cursorColumn1Based)),
    };

    const window = extractCompletionContextWindow(
      fileContent,
      monacoPosition.line - 1,
      monacoPosition.column - 1
    );

    const cacheKey = buildCompletionCacheKey({
      playgroundId,
      filePath: filePath || fileName || "",
      language,
      suggestionType,
      fileContent: window.content,
      cursorLine: window.cursorLine,
      cursorColumn: window.cursorColumn,
    });

    const now = nowFn();
    const cached = cache.get(cacheKey, now);
    if (cached) {
      onStatePatch({
        suggestion: cached.suggestion,
        position: monacoPosition,
        isLoading: false,
        error: null,
        errorKind: null,
        cooldownUntil: cooldown.getCooldownUntil(now),
      });
      return { status: "cache-hit", suggestion: cached.suggestion };
    }

    // Deduplicate identical in-flight context without cancelling and re-sending
    if (inFlightKey === cacheKey && abortController && !abortController.signal.aborted) {
      return { status: "deduplicated" };
    }

    // Enforce client cooldown cleanly (cache hits above still work during cooldown)
    const remainingCooldownMs = cooldown.getRemainingMs(now);
    if (remainingCooldownMs > 0) {
      const cooldownUntil = cooldown.getCooldownUntil(now);
      const seconds = Math.max(1, Math.ceil(remainingCooldownMs / 1000));
      onStatePatch({
        isLoading: false,
        error: `AI rate limit active. Try again in ${seconds}s.`,
        errorKind: "rate-limit",
        cooldownUntil,
      });
      return { status: "cooldown-blocked", cooldownUntil };
    }

    // Supersede obsolete in-flight request
    abortController?.abort();
    const controller = new AbortController();
    abortController = controller;
    inFlightKey = cacheKey;
    const reqId = ++requestSeq;

    onStatePatch({
      isLoading: true,
      error: null,
      errorKind: null,
      cooldownUntil: null,
    });

    const timeoutId = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchFn("/api/code-completion", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileContent: window.content,
          cursorLine: window.cursorLine,
          cursorColumn: window.cursorColumn,
          suggestionType,
          fileName: fileName || filePath || undefined,
          language,
        }),
        signal: controller.signal,
      });

      // Discard stale or cancelled responses across project/file switches
      if (
        reqId !== requestSeq ||
        controller.signal.aborted ||
        playgroundId !== activePlaygroundId ||
        (filePath && activeFilePath && filePath !== activeFilePath)
      ) {
        return { status: "aborted" };
      }

      if (!response.ok) {
        let errMessage = `AI completion unavailable (HTTP ${response.status})`;
        let retryAfterMs: number | null = null;
        try {
          const errBody = (await response.json()) as {
            error?: unknown;
            retryAfterMs?: unknown;
          };
          if (typeof errBody?.error === "string" && errBody.error.trim()) {
            errMessage = errBody.error;
          }
          if (typeof errBody?.retryAfterMs === "number") {
            retryAfterMs = errBody.retryAfterMs;
          }
        } catch {
          // Response body was not JSON
        }

        if (response.status === 429) {
          const retryAfterHeader = response.headers.get("retry-after");
          const currentNow = nowFn();
          const appliedMs = cooldown.recordRateLimit(
            { retryAfterHeader, retryAfterMs },
            currentNow
          );
          const cooldownUntil = cooldown.getCooldownUntil(currentNow);
          const seconds = Math.max(1, Math.ceil(appliedMs / 1000));
          onStatePatch({
            isLoading: false,
            suggestion: null,
            position: null,
            error: `AI rate limit reached. Cooldown ${seconds}s.`,
            errorKind: "rate-limit",
            cooldownUntil,
          });
          return { status: "error", cooldownUntil };
        }

        let errorKind: AIErrorKind = "server";
        if (response.status === 401) errorKind = "auth";
        else if (response.status === 503) errorKind = "config";
        else if (response.status === 400 || response.status === 413) errorKind = "validation";

        onStatePatch({
          isLoading: false,
          suggestion: null,
          position: null,
          error: errMessage,
          errorKind,
        });
        return { status: "error" };
      }

      const data = (await response.json()) as { suggestion?: unknown };
      if (
        reqId !== requestSeq ||
        controller.signal.aborted ||
        playgroundId !== activePlaygroundId
      ) {
        return { status: "aborted" };
      }

      cooldown.recordSuccess();

      const rawSuggestion =
        typeof data?.suggestion === "string" ? data.suggestion.replace(/\r/g, "") : "";

      if (
        rawSuggestion.trim().length > 0 &&
        !rawSuggestion.startsWith("// AI suggestion unavailable")
      ) {
        cache.set(
          cacheKey,
          {
            suggestion: rawSuggestion,
            position: monacoPosition,
          },
          nowFn()
        );

        onStatePatch({
          suggestion: rawSuggestion,
          position: monacoPosition,
          isLoading: false,
          error: null,
          errorKind: null,
          cooldownUntil: null,
        });
        return { status: "completed", suggestion: rawSuggestion };
      }

      onStatePatch({
        suggestion: null,
        position: null,
        isLoading: false,
        error: null,
        errorKind: null,
        cooldownUntil: null,
      });
      return { status: "empty" };
    } catch (error: unknown) {
      if (error instanceof Error && error.name === "AbortError") {
        if (reqId === requestSeq) {
          onStatePatch({ isLoading: false });
        }
        return { status: "aborted" };
      }

      if (reqId === requestSeq && playgroundId === activePlaygroundId) {
        onStatePatch({
          isLoading: false,
          error: "Network error reaching AI completion service.",
          errorKind: "network",
        });
      }
      return { status: "error" };
    } finally {
      clearTimeout(timeoutId);
      if (abortController === controller) {
        abortController = null;
        inFlightKey = null;
      }
    }
  };

  return {
    cache,
    cooldown,
    setActiveContext,
    cancelInFlight,
    resetForProject,
    requestCompletion,
  };
}
