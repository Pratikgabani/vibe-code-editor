import { type NextRequest, NextResponse } from "next/server";
import {
  isAccessControlError,
  requireAuthenticatedUser,
  requireOwnedPlayground,
} from "@/lib/playground-access";
import {
  chatUserRequestThrottler,
  serverGroqCooldownTracker,
} from "@/lib/ai-server-rate-limit";
import {
  buildChatMessagesForGroq,
  createThinkTagStripper,
  MAX_CHAT_REQUEST_BYTES,
  parseGroqSseChunk,
  validateChatRequestPayload,
} from "@/modules/playground/lib/ai-chat-utils";

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const GROQ_MODEL = "openai/gpt-oss-120b";
const GROQ_CHAT_TIMEOUT_MS = 45_000;
const MAX_CHAT_COMPLETION_TOKENS = 2_048;

const isDev = process.env.NODE_ENV !== "production";

function devLog(message: string, meta?: Record<string, unknown>) {
  if (isDev) {
    console.log(`[ai-chat] ${message}`, meta ?? "");
  }
}

function logFailure(stage: string, status: number, message: string) {
  console.error("[ai-chat] failure", { stage, status, message });
}

export async function POST(request: NextRequest) {
  try {
    // 1. Authentication
    let user: { id: string };
    try {
      user = await requireAuthenticatedUser();
    } catch (error) {
      if (isAccessControlError(error)) {
        logFailure("auth", error.status, error.message);
        return NextResponse.json(
          { error: error.message, stage: "auth", code: "UNAUTHORIZED" },
          { status: error.status }
        );
      }
      throw error;
    }

    // 2. Request byte limit & JSON parsing
    const contentLengthHeader = request.headers.get("content-length");
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_CHAT_REQUEST_BYTES) {
        logFailure("validation", 413, "Request payload exceeds limit");
        return NextResponse.json(
          {
            error: "Request payload exceeds maximum allowed size",
            stage: "validation",
            code: "PAYLOAD_TOO_LARGE",
          },
          { status: 413 }
        );
      }
    }

    let rawBodyText: string;
    try {
      rawBodyText = await request.text();
    } catch {
      logFailure("validation", 400, "Failed to read request body");
      return NextResponse.json(
        { error: "Invalid request body", stage: "validation", code: "INVALID_INPUT" },
        { status: 400 }
      );
    }

    if (Buffer.byteLength(rawBodyText, "utf8") > MAX_CHAT_REQUEST_BYTES) {
      logFailure("validation", 413, "Request body exceeds byte budget");
      return NextResponse.json(
        {
          error: "Request payload exceeds maximum allowed size",
          stage: "validation",
          code: "PAYLOAD_TOO_LARGE",
        },
        { status: 413 }
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawBodyText);
    } catch {
      logFailure("validation", 400, "Malformed JSON request body");
      return NextResponse.json(
        { error: "Invalid JSON request body", stage: "validation", code: "INVALID_INPUT" },
        { status: 400 }
      );
    }

    // 3. Strict input & conversation history validation
    const validation = validateChatRequestPayload(parsedBody);
    if (!validation.ok) {
      logFailure("validation", validation.status, validation.error);
      return NextResponse.json(
        {
          error: validation.error,
          stage: "validation",
          code: validation.code,
        },
        { status: validation.status }
      );
    }

    // 4. Verify playground ownership before checking provider quota or calling Groq
    try {
      await requireOwnedPlayground(validation.data.playgroundId, user.id);
    } catch (error) {
      if (isAccessControlError(error)) {
        logFailure("authorization", error.status, error.message);
        return NextResponse.json(
          { error: error.message, stage: "authorization", code: "FORBIDDEN" },
          { status: error.status }
        );
      }
      throw error;
    }

    // 5. Provider-wide 429 cooldown check (shared across AI endpoints)
    const providerCooldownMs = serverGroqCooldownTracker.getRemainingMs();
    if (providerCooldownMs > 0) {
      const retryAfterSeconds = Math.max(1, Math.ceil(providerCooldownMs / 1000));
      logFailure("rate-limit", 429, "Blocked during active provider cooldown");
      return NextResponse.json(
        {
          error: "AI service is temporarily rate-limited. Please wait before trying again.",
          stage: "rate-limit",
          code: "RATE_LIMITED",
          retryAfterMs: providerCooldownMs,
        },
        {
          status: 429,
          headers: { "Retry-After": String(retryAfterSeconds) },
        }
      );
    }

    // 6. Per-authenticated-user request throttle (independent of provider cooldown)
    const throttleDecision = chatUserRequestThrottler.checkAndRecord(user.id);
    if (!throttleDecision.allowed) {
      const retryAfterSeconds = Math.max(1, Math.ceil(throttleDecision.retryAfterMs / 1000));
      logFailure("user-throttle", 429, "User exceeded AI chat request rate");
      return NextResponse.json(
        {
          error: "You are sending chat messages too quickly. Please wait before retrying.",
          stage: "user-throttle",
          code: "USER_RATE_LIMITED",
          retryAfterMs: throttleDecision.retryAfterMs,
        },
        {
          status: 429,
          headers: { "Retry-After": String(retryAfterSeconds) },
        }
      );
    }

    // 7. Provider credentials check
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) {
      logFailure("provider-init", 503, "Missing GROQ_API_KEY");
      return NextResponse.json(
        {
          error: "AI chat service is not configured on the server.",
          stage: "provider-init",
          code: "CONFIG_MISSING",
        },
        { status: 503 }
      );
    }

    // 8. Build prompt messages & call Groq with streaming enabled
    const built = buildChatMessagesForGroq(validation.data);
    devLog("AI chat request initiated", {
      playgroundId: validation.data.playgroundId,
      historyCount: validation.data.history.length,
      hasActiveFile: built.hasActiveFile,
      contextTruncated: built.contextTruncated,
    });

    const requestAborted = request.signal;
    const timeoutSignal = AbortSignal.timeout(GROQ_CHAT_TIMEOUT_MS);
    const combinedSignal = requestAborted
      ? AbortSignal.any([requestAborted, timeoutSignal])
      : timeoutSignal;

    let upstreamResponse: Response;
    try {
      upstreamResponse = await fetch(GROQ_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        signal: combinedSignal,
        body: JSON.stringify({
          model: GROQ_MODEL,
          messages: built.messages,
          temperature: 0.3,
          max_completion_tokens: MAX_CHAT_COMPLETION_TOKENS,
          stream: true,
          reasoning_effort: "low",
        }),
      });
    } catch (error: unknown) {
      if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
        const isTimeout = error.name === "TimeoutError";
        const status = isTimeout ? 504 : 499;
        logFailure("provider-request", status, isTimeout ? "Upstream timed out" : "Client aborted");
        return NextResponse.json(
          {
            error: isTimeout ? "AI chat request timed out." : "AI chat request cancelled.",
            stage: "provider-request",
            code: isTimeout ? "TIMEOUT" : "ABORTED",
          },
          { status }
        );
      }

      logFailure("provider-request", 502, "Network error reaching AI provider");
      return NextResponse.json(
        {
          error: "AI chat service is temporarily unavailable.",
          stage: "provider-request",
          code: "PROVIDER_UNAVAILABLE",
        },
        { status: 502 }
      );
    }

    if (!upstreamResponse.ok) {
      if (upstreamResponse.status === 429) {
        const retryAfterHeader = upstreamResponse.headers.get("retry-after");
        const retryAfterMs = serverGroqCooldownTracker.recordRateLimit({ retryAfterHeader });
        const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
        logFailure("rate-limit", 429, "Upstream provider rate limit");
        return NextResponse.json(
          {
            error: "AI service rate limit reached. Please wait before trying again.",
            stage: "rate-limit",
            code: "RATE_LIMITED",
            retryAfterMs,
          },
          {
            status: 429,
            headers: { "Retry-After": String(retryAfterSeconds) },
          }
        );
      }

      if (upstreamResponse.status === 401 || upstreamResponse.status === 403) {
        logFailure("provider-request", 503, "Upstream provider authentication failure");
        return NextResponse.json(
          {
            error: "AI chat provider credentials are invalid or unauthorized.",
            stage: "provider-request",
            code: "PROVIDER_AUTH_ERROR",
          },
          { status: 503 }
        );
      }

      logFailure("provider-request", 502, `Upstream status ${upstreamResponse.status}`);
      return NextResponse.json(
        {
          error: "AI chat service is temporarily unavailable.",
          stage: "provider-request",
          code: "PROVIDER_UNAVAILABLE",
        },
        { status: 502 }
      );
    }

    if (!upstreamResponse.body) {
      logFailure("provider-request", 502, "Upstream response missing body stream");
      return NextResponse.json(
        {
          error: "AI chat service returned an unreadable stream.",
          stage: "provider-request",
          code: "PROVIDER_UNAVAILABLE",
        },
        { status: 502 }
      );
    }

    serverGroqCooldownTracker.recordSuccess();

    const upstreamReader = upstreamResponse.body.getReader();
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    const thinkStripper = createThinkTagStripper();

    let sseBuffer = "";
    let emittedAnyContent = false;
    let sawDone = false;
    let finishReason: string | null = null;
    let malformedEvents = 0;
    let streamClosed = false;

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const sendEvent = (payload: Record<string, unknown>) => {
          if (streamClosed) return;
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        };

        const closeStream = () => {
          if (streamClosed) return;
          streamClosed = true;
          try {
            controller.close();
          } catch {
            // Stream already closed
          }
        };

        const onRequestAbort = () => {
          void upstreamReader.cancel().catch(() => {});
        };
        requestAborted?.addEventListener("abort", onRequestAbort, { once: true });

        try {
          if (built.contextTruncated) {
            sendEvent({
              type: "meta",
              contextTruncated: true,
              hasActiveFile: built.hasActiveFile,
            });
          }

          while (!streamClosed) {
            if (requestAborted?.aborted) {
              break;
            }

            const { value, done } = await upstreamReader.read();
            if (done) {
              const tailText = decoder.decode() + "\n";
              const finalParsed = parseGroqSseChunk(tailText, sseBuffer);
              sseBuffer = finalParsed.remainingBuffer;
              for (const ev of finalParsed.events) {
                if (ev.type === "delta") {
                  const clean = thinkStripper.push(ev.content);
                  if (clean.length > 0) {
                    emittedAnyContent = true;
                    sendEvent({ type: "delta", content: clean });
                  }
                } else if (ev.type === "done") {
                  sawDone = true;
                  finishReason = ev.finishReason ?? finishReason;
                } else if (ev.type === "malformed") {
                  malformedEvents += 1;
                }
              }
              const flushed = thinkStripper.flush();
              if (flushed.length > 0) {
                emittedAnyContent = true;
                sendEvent({ type: "delta", content: flushed });
              }
              break;
            }

            const chunkText = decoder.decode(value, { stream: true });
            const parsed = parseGroqSseChunk(chunkText, sseBuffer);
            sseBuffer = parsed.remainingBuffer;

            for (const ev of parsed.events) {
              if (ev.type === "delta") {
                const clean = thinkStripper.push(ev.content);
                if (clean.length > 0) {
                  emittedAnyContent = true;
                  sendEvent({ type: "delta", content: clean });
                }
              } else if (ev.type === "done") {
                sawDone = true;
                finishReason = ev.finishReason ?? finishReason;
              } else if (ev.type === "malformed") {
                malformedEvents += 1;
                if (malformedEvents >= 5) {
                  throw new Error("Upstream stream returned repeated malformed events");
                }
              }
            }
          }

          if (requestAborted?.aborted) {
            closeStream();
            return;
          }

          if (!sawDone) {
            sendEvent({
              type: "error",
              code: "STREAM_INTERRUPTED",
              error: "AI response was interrupted before completion.",
            });
          } else if (!emittedAnyContent) {
            sendEvent({
              type: "error",
              code: "EMPTY_RESPONSE",
              error: "AI returned an empty response. Please try again.",
            });
          } else {
            sendEvent({
              type: "done",
              finishReason,
            });
          }

          closeStream();
        } catch (error: unknown) {
          if (requestAborted?.aborted) {
            closeStream();
            return;
          }
          const isTimeout = error instanceof Error && error.name === "TimeoutError";
          logFailure(
            "stream",
            isTimeout ? 504 : 502,
            isTimeout ? "Stream timed out" : "Stream interrupted"
          );
          sendEvent({
            type: "error",
            code: isTimeout ? "TIMEOUT" : "STREAM_INTERRUPTED",
            error: isTimeout
              ? "AI response timed out before finishing."
              : "AI response was interrupted before completion.",
          });
          closeStream();
        } finally {
          requestAborted?.removeEventListener("abort", onRequestAbort);
          try {
            await upstreamReader.cancel();
          } catch {
            // Ignore cleanup errors
          }
        }
      },
      async cancel() {
        streamClosed = true;
        try {
          await upstreamReader.cancel();
        } catch {
          // Ignore cancel errors
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown internal error";
    logFailure("unhandled", 500, message);
    return NextResponse.json(
      { error: "Internal server error", stage: "unhandled", code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
