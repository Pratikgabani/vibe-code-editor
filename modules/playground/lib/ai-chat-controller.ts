import { createCooldownTracker, parseRetryAfterMs } from "@/modules/playground/lib/ai-rate-limit";
import type { ActiveFileChatContext, ChatHistoryTurn } from "@/modules/playground/lib/ai-chat-utils";

export interface MessageEditorTarget {
  playgroundId: string;
  fileId: string;
  modelUri?: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt: number;
  status: "complete" | "streaming" | "stopped" | "error";
  errorMessage?: string;
  contextFilePath?: string;
  contextTruncated?: boolean;
  editorTarget?: MessageEditorTarget;
}

export interface AIChatState {
  playgroundId: string;
  messages: ChatMessage[];
  isStreaming: boolean;
  error: string | null;
  errorCode: string | null;
  cooldownUntil: number | null;
}

export interface SendChatInput {
  playgroundId: string;
  message: string;
  activeFile?: ActiveFileChatContext;
  editorTarget?: MessageEditorTarget;
  retryFailedTurn?: boolean;
}

export interface SendChatOutcome {
  status:
    | "skipped"
    | "cooldown-blocked"
    | "completed"
    | "stopped"
    | "error";
}

function makeMessageId(prefix: string, seq: number): string {
  return `${prefix}-${Date.now()}-${seq}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Stateful in-memory AI chat conversation controller supporting streaming SSE deltas,
 * cancellation, clean error recovery, and retry without duplicating prior turns.
 */
export function createAIChatController(options?: {
  nowFn?: () => number;
  fetchFn?: typeof fetch;
  onStateChange?: (state: AIChatState) => void;
}) {
  const nowFn = options?.nowFn ?? (() => Date.now());
  const fetchFn = options?.fetchFn ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
  const notify = options?.onStateChange ?? (() => {});

  const cooldown = createCooldownTracker();
  let abortController: AbortController | null = null;
  let requestSeq = 0;

  let state: AIChatState = {
    playgroundId: "",
    messages: [],
    isStreaming: false,
    error: null,
    errorCode: null,
    cooldownUntil: null,
  };

  let lastRequestInput: {
    message: string;
    activeFile?: ActiveFileChatContext;
    editorTarget?: MessageEditorTarget;
  } | null = null;

  const setState = (updater: (prev: AIChatState) => AIChatState) => {
    state = updater(state);
    notify(state);
  };

  const getState = (): AIChatState => state;

  const resetForPlayground = (playgroundId: string) => {
    if (state.playgroundId === playgroundId) return;
    requestSeq += 1;
    abortController?.abort();
    abortController = null;
    lastRequestInput = null;
    const now = nowFn();
    state = {
      playgroundId,
      messages: [],
      isStreaming: false,
      error: null,
      errorCode: null,
      cooldownUntil: cooldown.getCooldownUntil(now),
    };
    notify(state);
  };

  const clearConversation = () => {
    requestSeq += 1;
    abortController?.abort();
    abortController = null;
    lastRequestInput = null;
    const now = nowFn();
    setState((prev) => ({
      ...prev,
      messages: [],
      isStreaming: false,
      error: null,
      errorCode: null,
      cooldownUntil: cooldown.getCooldownUntil(now),
    }));
  };

  const dismissError = () => {
    setState((prev) => ({
      ...prev,
      error: null,
      errorCode: null,
    }));
  };

  const stopGeneration = () => {
    if (!state.isStreaming) return;
    requestSeq += 1;
    abortController?.abort();
    abortController = null;

    setState((prev) => {
      const nextMessages = prev.messages
        .map((msg) => {
          if (msg.status !== "streaming") return msg;
          if (msg.content.trim().length === 0) {
            return null;
          }
          return { ...msg, status: "stopped" as const };
        })
        .filter((msg): msg is ChatMessage => msg !== null);

      return {
        ...prev,
        messages: nextMessages,
        isStreaming: false,
      };
    });
  };

  const sendMessage = async (input: SendChatInput): Promise<SendChatOutcome> => {
    const trimmed = input.message.trim();
    if (!trimmed || state.isStreaming) {
      return { status: "skipped" };
    }

    if (input.playgroundId !== state.playgroundId) {
      resetForPlayground(input.playgroundId);
    }

    const now = nowFn();
    if (cooldown.isInCooldown(now)) {
      const until = cooldown.getCooldownUntil(now);
      const waitSeconds = Math.max(1, Math.ceil(((until ?? now) - now) / 1000));
      setState((prev) => ({
        ...prev,
        error: `AI rate-limited. Please wait ${waitSeconds}s before trying again.`,
        errorCode: "RATE_LIMITED",
        cooldownUntil: until,
      }));
      return { status: "cooldown-blocked" };
    }

    const seq = ++requestSeq;
    abortController?.abort();
    const controller = new AbortController();
    abortController = controller;

    // Build history from completed turns BEFORE adding the new message
    const baseMessages = [...state.messages];
    const lastMsg = baseMessages[baseMessages.length - 1];
    const prevMsg = baseMessages[baseMessages.length - 2];

    let historySource = baseMessages;
    let reuseUserMessage = false;

    if (
      input.retryFailedTurn &&
      lastMsg &&
      lastMsg.role === "assistant" &&
      (lastMsg.status === "error" || lastMsg.status === "stopped") &&
      prevMsg &&
      prevMsg.role === "user"
    ) {
      // Remove the failed/stopped assistant turn and reuse the existing user turn
      historySource = baseMessages.slice(0, -2);
      reuseUserMessage = true;
    }

    const historyPayload: ChatHistoryTurn[] = historySource
      .filter((m) => m.status === "complete" && m.content.trim().length > 0)
      .slice(-12)
      .map((m) => ({ role: m.role, content: m.content }));

    lastRequestInput = {
      message: trimmed,
      activeFile: input.activeFile,
      editorTarget: input.editorTarget,
    };

    const userMsg: ChatMessage | null = reuseUserMessage
      ? null
      : {
          id: makeMessageId("user", seq),
          role: "user",
          content: trimmed,
          createdAt: now,
          status: "complete",
          contextFilePath: input.activeFile?.filePath,
          editorTarget: input.editorTarget,
        };

    const assistantId = makeMessageId("assistant", seq);
    const assistantPlaceholder: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      createdAt: now + 1,
      status: "streaming",
      contextFilePath: input.activeFile?.filePath,
      editorTarget: input.editorTarget,
    };

    setState((prev) => {
      const preserved = reuseUserMessage ? prev.messages.slice(0, -1) : prev.messages;
      return {
        ...prev,
        messages: userMsg
          ? [...preserved, userMsg, assistantPlaceholder]
          : [...preserved, assistantPlaceholder],
        isStreaming: true,
        error: null,
        errorCode: null,
        cooldownUntil: null,
      };
    });

    const isStale = () => seq !== requestSeq || state.playgroundId !== input.playgroundId;

    const failAssistantTurn = (
      errorMessage: string,
      errorCode: string,
      cooldownUntilValue: number | null = null
    ): SendChatOutcome => {
      if (isStale()) return { status: "stopped" };
      setState((prev) => ({
        ...prev,
        isStreaming: false,
        error: errorMessage,
        errorCode,
        cooldownUntil: cooldownUntilValue,
        messages: prev.messages.map((m) =>
          m.id === assistantId
            ? {
                ...m,
                status: "error",
                errorMessage,
              }
            : m
        ),
      }));
      return { status: "error" };
    };

    try {
      const response = await fetchFn("/api/ai-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          playgroundId: input.playgroundId,
          message: trimmed,
          history: historyPayload,
          activeFile: input.activeFile,
        }),
      });

      if (isStale()) {
        return { status: "stopped" };
      }

      if (!response.ok) {
        let errorJson: { error?: string; code?: string; retryAfterMs?: number } = {};
        try {
          errorJson = (await response.json()) as typeof errorJson;
        } catch {
          // ignore non-JSON body
        }

        if (response.status === 429) {
          const retryHeader = response.headers.get("retry-after");
          const currentNow = nowFn();
          const appliedMs = cooldown.recordRateLimit(
            {
              retryAfterHeader: retryHeader,
              retryAfterMs: errorJson.retryAfterMs ?? parseRetryAfterMs(retryHeader, currentNow),
            },
            currentNow
          );
          const cooldownUntilValue = currentNow + appliedMs;
          const waitSec = Math.max(1, Math.ceil(appliedMs / 1000));
          return failAssistantTurn(
            errorJson.error || `AI rate limit reached. Wait ${waitSec}s before retrying.`,
            errorJson.code || "RATE_LIMITED",
            cooldownUntilValue
          );
        }

        return failAssistantTurn(
          errorJson.error || `Chat request failed (${response.status}).`,
          errorJson.code || (response.status === 401 ? "UNAUTHORIZED" : "REQUEST_FAILED")
        );
      }

      if (!response.body) {
        return failAssistantTurn("Empty response stream from server.", "STREAM_INTERRUPTED");
      }

      cooldown.recordSuccess();

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = "";
      let streamCompleted = false;
      let streamFailed: { error: string; code: string } | null = null;

      let abortWaitResolve: (() => void) | null = null;
      const abortPromise = new Promise<{ value: undefined; done: true; aborted: true }>((resolve) => {
        abortWaitResolve = () => resolve({ value: undefined, done: true, aborted: true });
      });
      const onReaderAbort = () => {
        void reader.cancel().catch(() => {});
        abortWaitResolve?.();
      };
      controller.signal.addEventListener("abort", onReaderAbort, { once: true });

      try {
        while (true) {
          if (isStale() || controller.signal.aborted) {
            try {
              await reader.cancel();
            } catch {
              // ignore
            }
            return { status: "stopped" };
          }

          const readResult = (await Promise.race([
            reader.read(),
            abortPromise,
          ])) as { value?: Uint8Array; done: boolean; aborted?: boolean };

          if (readResult.aborted || isStale() || controller.signal.aborted) {
            try {
              await reader.cancel();
            } catch {
              // ignore
            }
            return { status: "stopped" };
          }

          const { value, done } = readResult;
          const chunkText = done ? decoder.decode() + "\n" : decoder.decode(value, { stream: true });
        sseBuffer += chunkText;

        const lines = sseBuffer.split(/\r?\n/);
        sseBuffer = done ? "" : (lines.pop() ?? "");

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) continue;
          const payloadStr = line.slice(5).trim();
          if (!payloadStr) continue;

          let parsed: {
            type?: string;
            content?: string;
            error?: string;
            code?: string;
            contextTruncated?: boolean;
          };
          try {
            parsed = JSON.parse(payloadStr) as typeof parsed;
          } catch {
            continue;
          }

          if (isStale()) return { status: "stopped" };

          if (parsed.type === "meta" && parsed.contextTruncated) {
            setState((prev) => ({
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === assistantId ? { ...m, contextTruncated: true } : m
              ),
            }));
          } else if (parsed.type === "delta" && typeof parsed.content === "string") {
            const deltaText = parsed.content;
            setState((prev) => ({
              ...prev,
              messages: prev.messages.map((m) =>
                m.id === assistantId ? { ...m, content: m.content + deltaText } : m
              ),
            }));
          } else if (parsed.type === "done") {
            streamCompleted = true;
          } else if (parsed.type === "error") {
            streamFailed = {
              error: parsed.error || "AI response was interrupted.",
              code: parsed.code || "STREAM_INTERRUPTED",
            };
          }
        }

          if (done) {
            break;
          }
        }
      } finally {
        controller.signal.removeEventListener("abort", onReaderAbort);
      }

      if (isStale()) return { status: "stopped" };

      if (streamFailed) {
        return failAssistantTurn(streamFailed.error, streamFailed.code);
      }

      if (!streamCompleted) {
        return failAssistantTurn(
          "Response stream ended unexpectedly before completion.",
          "STREAM_INTERRUPTED"
        );
      }

      setState((prev) => ({
        ...prev,
        isStreaming: false,
        cooldownUntil: null,
        messages: prev.messages.map((m) =>
          m.id === assistantId ? { ...m, status: "complete" } : m
        ),
      }));
      return { status: "completed" };
    } catch (error: unknown) {
      if (
        isStale() ||
        controller.signal.aborted ||
        (error instanceof Error && error.name === "AbortError")
      ) {
        return { status: "stopped" };
      }

      return failAssistantTurn(
        "Unable to reach the AI chat service. Check your connection and try again.",
        "NETWORK_ERROR"
      );
    } finally {
      if (abortController === controller) {
        abortController = null;
      }
    }
  };

  const retryLastMessage = async (
    playgroundId: string,
    latestActiveFile?: ActiveFileChatContext,
    latestEditorTarget?: MessageEditorTarget
  ): Promise<SendChatOutcome> => {
    if (!lastRequestInput || state.isStreaming) {
      return { status: "skipped" };
    }
    return sendMessage({
      playgroundId,
      message: lastRequestInput.message,
      activeFile: latestActiveFile ?? lastRequestInput.activeFile,
      editorTarget: latestEditorTarget ?? lastRequestInput.editorTarget,
      retryFailedTurn: true,
    });
  };

  return {
    getState,
    resetForPlayground,
    clearConversation,
    dismissError,
    stopGeneration,
    sendMessage,
    retryLastMessage,
    canRetry: () => Boolean(lastRequestInput && !state.isStreaming),
  };
}
