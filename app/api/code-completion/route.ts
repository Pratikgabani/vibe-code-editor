import { type NextRequest, NextResponse } from "next/server"
import { AuthError, requireAuthenticatedUser } from "@/lib/playground-access"
import { createCooldownTracker } from "@/modules/playground/lib/ai-rate-limit"

const isDev = process.env.NODE_ENV !== "production"

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"
const GROQ_MODEL = "openai/gpt-oss-120b"
const GROQ_TIMEOUT_MS = 15000
const MAX_COMPLETION_TOKENS = 512
const MAX_REQUEST_BYTES = 160_000
const MAX_FILE_CONTENT_CHARS = 120_000
const MAX_CURSOR_COORD = 500_000

/**
 * Lightweight per-process cooldown guard protecting the configured GROQ_API_KEY
 * against repeated bursts during an active 429 window.
 * Note: module-level state applies to this Node server process only and is not a
 * globally distributed rate limiter across multiple server instances.
 */
const serverCooldownTracker = createCooldownTracker()

interface CodeSuggestionRequest {
  fileContent: string
  cursorLine: number
  cursorColumn: number
  suggestionType: string
  fileName?: string
  language?: string
}

interface CodeContext {
  language: string
  framework: string
  beforeContext: string
  currentLine: string
  afterContext: string
  cursorPosition: { line: number; column: number }
  isInFunction: boolean
  isInClass: boolean
  isAfterComment: boolean
  incompletePatterns: string[]
}

function devLog(message: string, meta?: Record<string, unknown>) {
  if (isDev) {
    console.log(`[code-completion] ${message}`, meta ?? "")
  }
}

function logFailure(stage: string, status: number, message: string) {
  console.error(`[code-completion] failure`, { stage, status, message })
}

export async function POST(request: NextRequest) {
  const startedAt = Date.now()

  try {
    try {
      await requireAuthenticatedUser()
    } catch (error) {
      if (error instanceof AuthError) {
        logFailure("auth", 401, "Unauthorized")
        return NextResponse.json(
          { error: "Unauthorized", stage: "auth" },
          { status: 401 },
        )
      }
      throw error
    }

    const contentLengthHeader = request.headers.get("content-length")
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader)
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_REQUEST_BYTES) {
        logFailure("validation", 413, "Request payload exceeds limit")
        return NextResponse.json(
          {
            error: "Request payload exceeds maximum allowed size",
            stage: "validation",
            code: "PAYLOAD_TOO_LARGE",
          },
          { status: 413 },
        )
      }
    }

    let rawBodyText: string
    try {
      rawBodyText = await request.text()
    } catch {
      logFailure("validation", 400, "Failed to read request body")
      return NextResponse.json(
        { error: "Invalid request body", stage: "validation", code: "INVALID_INPUT" },
        { status: 400 },
      )
    }

    if (rawBodyText.length > MAX_REQUEST_BYTES) {
      logFailure("validation", 413, "Request body exceeds byte budget")
      return NextResponse.json(
        {
          error: "Request payload exceeds maximum allowed size",
          stage: "validation",
          code: "PAYLOAD_TOO_LARGE",
        },
        { status: 413 },
      )
    }

    let body: Partial<CodeSuggestionRequest>
    try {
      body = JSON.parse(rawBodyText) as Partial<CodeSuggestionRequest>
    } catch {
      logFailure("validation", 400, "Malformed JSON request body")
      return NextResponse.json(
        { error: "Invalid JSON request body", stage: "validation", code: "INVALID_INPUT" },
        { status: 400 },
      )
    }

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      logFailure("validation", 400, "Request body must be a JSON object")
      return NextResponse.json(
        { error: "Invalid request payload", stage: "validation", code: "INVALID_INPUT" },
        { status: 400 },
      )
    }

    const { fileContent, cursorLine, cursorColumn, suggestionType, fileName, language } = body

    if (typeof fileContent !== "string") {
      logFailure("validation", 400, "Invalid fileContent field")
      return NextResponse.json(
        { error: "Invalid input parameters", stage: "validation", code: "INVALID_INPUT" },
        { status: 400 },
      )
    }

    if (fileContent.length > MAX_FILE_CONTENT_CHARS) {
      logFailure("validation", 413, "fileContent exceeds maximum character limit")
      return NextResponse.json(
        {
          error: "File content exceeds maximum allowed completion size",
          stage: "validation",
          code: "PAYLOAD_TOO_LARGE",
        },
        { status: 413 },
      )
    }

    // Validate remaining inputs (empty string fileContent is allowed for new files)
    if (
      typeof cursorLine !== "number" ||
      !Number.isFinite(cursorLine) ||
      cursorLine < 0 ||
      cursorLine > MAX_CURSOR_COORD ||
      typeof cursorColumn !== "number" ||
      !Number.isFinite(cursorColumn) ||
      cursorColumn < 0 ||
      cursorColumn > MAX_CURSOR_COORD ||
      typeof suggestionType !== "string" ||
      !suggestionType.trim() ||
      suggestionType.length > 64 ||
      (fileName !== undefined && (typeof fileName !== "string" || fileName.length > 512)) ||
      (language !== undefined && (typeof language !== "string" || language.length > 64))
    ) {
      logFailure("validation", 400, "Invalid input parameters")
      return NextResponse.json(
        { error: "Invalid input parameters", stage: "validation", code: "INVALID_INPUT" },
        { status: 400 },
      )
    }

    const remainingCooldownMs = serverCooldownTracker.getRemainingMs()
    if (remainingCooldownMs > 0) {
      const retryAfterSeconds = Math.max(1, Math.ceil(remainingCooldownMs / 1000))
      logFailure("rate-limit", 429, "Blocked during active server cooldown")
      return NextResponse.json(
        {
          error: "AI service is temporarily rate-limited. Please wait before trying again.",
          stage: "rate-limit",
          code: "RATE_LIMITED",
          retryAfterMs: remainingCooldownMs,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(retryAfterSeconds),
          },
        },
      )
    }

    devLog("API request received", {
      fileName: fileName || "unknown",
      requestedLanguage: language || "auto",
      cursorLine,
      cursorColumn,
      suggestionType,
      contentLength: fileContent.length,
    })

    // Analyze code context
    const context = analyzeCodeContext(fileContent, cursorLine, cursorColumn, fileName, language)

    // Build AI prompt
    const prompt = buildPrompt(context, suggestionType)

    // Call AI service
    const result = await generateSuggestion(prompt, context, request.signal)

    if (!result.ok) {
      logFailure(result.stage, result.status, result.error)
      const headers: Record<string, string> = {}
      if (result.status === 429 && result.retryAfterMs) {
        headers["Retry-After"] = String(Math.max(1, Math.ceil(result.retryAfterMs / 1000)))
      }
      return NextResponse.json(
        {
          error: result.error,
          stage: result.stage,
          code: result.code,
          ...(result.retryAfterMs ? { retryAfterMs: result.retryAfterMs } : {}),
        },
        { status: result.status, headers },
      )
    }

    devLog("Response parsed successfully", {
      language: context.language,
      framework: context.framework,
      suggestionLength: result.suggestion.length,
      latencyMs: Date.now() - startedAt,
    })

    return NextResponse.json({
      suggestion: result.suggestion,
      context,
      metadata: {
        language: context.language,
        framework: context.framework,
        position: context.cursorPosition,
        finishReason: result.finishReason,
        generatedAt: new Date().toISOString(),
      },
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown internal error"
    logFailure("unhandled", 500, message)
    return NextResponse.json(
      { error: "Internal server error", stage: "unhandled" },
      { status: 500 },
    )
  }
}

/**
 * Analyze the code context around the cursor position
 */
function analyzeCodeContext(
  content: string,
  rawLine: number,
  rawColumn: number,
  fileName?: string,
  explicitLanguage?: string,
): CodeContext {
  const lines = content.split("\n")
  const line = Math.max(0, Math.min(Math.floor(rawLine), Math.max(0, lines.length - 1)))
  const currentLine = lines[line] ?? ""
  const column = Math.max(0, Math.min(Math.floor(rawColumn), currentLine.length))

  // Keep context compact while including enough surrounding code (imports/signatures)
  const beforeRadius = 20
  const afterRadius = 8
  const startLine = Math.max(0, line - beforeRadius)
  const endLine = Math.min(lines.length, line + afterRadius + 1)

  let beforeContext = lines.slice(startLine, line).join("\n")
  let afterContext = lines.slice(line + 1, endLine).join("\n")

  // Bound character length to keep prompt fast and within token limits
  if (beforeContext.length > 2000) {
    beforeContext = beforeContext.slice(-2000)
  }
  if (afterContext.length > 800) {
    afterContext = afterContext.slice(0, 800)
  }

  const language = detectLanguage(content, fileName, explicitLanguage)
  const framework = detectFramework(content)

  const isInFunction = detectInFunction(lines, line)
  const isInClass = detectInClass(lines, line)
  const isAfterComment = detectAfterComment(currentLine, column)
  const incompletePatterns = detectIncompletePatterns(currentLine, column)

  return {
    language,
    framework,
    beforeContext,
    currentLine,
    afterContext,
    cursorPosition: { line, column },
    isInFunction,
    isInClass,
    isAfterComment,
    incompletePatterns,
  }
}

/**
 * Build AI fill-in-the-middle prompt based on context
 */
function buildPrompt(context: CodeContext, suggestionType: string): string {
  const before = context.beforeContext
  const cursorLine = context.currentLine
  const prefix = cursorLine.substring(0, context.cursorPosition.column)
  const suffix = cursorLine.substring(context.cursorPosition.column)
  const after = context.afterContext

  const langTag =
    context.framework !== "None" ? `${context.language} (${context.framework})` : context.language

  const parts = [
    `[${langTag}] Task: ${suggestionType}. Insert code strictly at <CURSOR>.`,
    `Do NOT repeat code already present before or after <CURSOR>. Output ONLY the inserted code.`,
  ]

  if (before) parts.push(before)
  parts.push(`${prefix}<CURSOR>${suffix}`)
  if (after) parts.push(after)

  return parts.join("\n")
}

type GenerationResult =
  | { ok: true; suggestion: string; finishReason: string | null }
  | { ok: false; status: number; stage: string; code: string; error: string; retryAfterMs?: number }

/**
 * Generate suggestion using Groq AI service
 */
async function generateSuggestion(
  prompt: string,
  context: CodeContext,
  requestSignal?: AbortSignal,
): Promise<GenerationResult> {
  const apiKey = process.env.GROQ_API_KEY?.trim()
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      stage: "provider-init",
      code: "CONFIG_MISSING",
      error: "AI completion is not configured on the server.",
    }
  }

  devLog("AI provider initialized", {
    provider: "groq",
    model: GROQ_MODEL,
    maxCompletionTokens: MAX_COMPLETION_TOKENS,
  })

  const timeoutSignal = AbortSignal.timeout(GROQ_TIMEOUT_MS)
  const combinedSignal = requestSignal
    ? AbortSignal.any([requestSignal, timeoutSignal])
    : timeoutSignal

  try {
    const response = await fetch(GROQ_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: combinedSignal,
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [
          {
            role: "system",
            content:
              "You are an inline code completion engine. Complete ONLY the code that belongs at <CURSOR>. Reply with raw code only: no markdown code fences, no explanations, no <CURSOR> token, and do not repeat existing prefix or suffix text.",
          },
          {
            role: "user",
            content: prompt,
          },
        ],
        temperature: 0.2,
        // Reasoning models count internal reasoning tokens toward max_completion_tokens;
        // 64 tokens was exhausted by reasoning alone, yielding empty message.content.
        max_completion_tokens: MAX_COMPLETION_TOKENS,
        stream: false,
        reasoning_effort: "low",
      }),
    })

    if (!response.ok) {
      if (response.status === 429) {
        const retryAfterHeader = response.headers.get("retry-after")
        const retryAfterMs = serverCooldownTracker.recordRateLimit({ retryAfterHeader })
        return {
          ok: false,
          status: 429,
          stage: "rate-limit",
          code: "RATE_LIMITED",
          error: "AI service rate limit reached. Please wait before trying again.",
          retryAfterMs,
        }
      }

      if (response.status === 401 || response.status === 403) {
        console.error("[code-completion] upstream provider authentication failure", {
          status: response.status,
        })
        return {
          ok: false,
          status: 503,
          stage: "provider-request",
          code: "PROVIDER_AUTH_ERROR",
          error: "AI completion provider credentials are invalid or unauthorized.",
        }
      }

      console.error("[code-completion] upstream provider error", { status: response.status })
      return {
        ok: false,
        status: 502,
        stage: "provider-request",
        code: "PROVIDER_UNAVAILABLE",
        error: "AI completion service is temporarily unavailable.",
      }
    }

    serverCooldownTracker.recordSuccess()

    const data = await response.json()
    const choice = data?.choices?.[0]
    const finishReason: string | null = choice?.finish_reason ?? null
    const rawContent = typeof choice?.message?.content === "string" ? choice.message.content : ""

    devLog("Model response received", {
      status: response.status,
      finishReason,
      rawLength: rawContent.length,
    })

    const suggestion = cleanModelSuggestion(rawContent, context)

    return {
      ok: true,
      suggestion,
      finishReason,
    }
  } catch (error: unknown) {
    if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) {
      const isTimeout = error.name === "TimeoutError"
      return {
        ok: false,
        status: isTimeout ? 504 : 499,
        stage: "provider-request",
        code: isTimeout ? "TIMEOUT" : "ABORTED",
        error: isTimeout ? "AI request timed out" : "AI request aborted",
      }
    }

    return {
      ok: false,
      status: 502,
      stage: "provider-request",
      code: "PROVIDER_UNAVAILABLE",
      error: "Failed to reach AI completion service.",
    }
  }
}

/**
 * Clean up raw model output without destroying needed leading whitespace/indentation
 */
function cleanModelSuggestion(raw: string, context: CodeContext): string {
  if (!raw) return ""

  // Remove any <think>...</think> reasoning block if emitted inline
  let suggestion = raw.replace(/<think>[\s\S]*?<\/think>/gi, "")

  // Normalize CRLF -> LF
  suggestion = suggestion.replace(/\r\n/g, "\n").replace(/\r/g, "")

  // Unwrap markdown fenced code block if the model included one
  const fenceMatch = suggestion.match(/```[\w-]*\n([\s\S]*?)```/)
  if (fenceMatch) {
    suggestion = fenceMatch[1]
  } else {
    suggestion = suggestion.replace(/^```[\w-]*\n?/, "").replace(/\n?```$/, "")
  }

  // Remove any echoed cursor tokens
  suggestion = suggestion.replace(/<CURSOR>|\|CURSOR\|/g, "")

  // Only trim trailing whitespace so meaningful leading space/newline/indentation is preserved
  suggestion = suggestion.replace(/\s+$/, "")

  // Avoid repeating the current line's prefix if the model echoed it
  const prefix = context.currentLine.substring(0, context.cursorPosition.column)
  if (prefix.length > 0 && suggestion.startsWith(prefix)) {
    suggestion = suggestion.slice(prefix.length)
  } else {
    const trimmedPrefix = prefix.trimStart()
    if (trimmedPrefix.length >= 3 && suggestion.startsWith(trimmedPrefix)) {
      suggestion = suggestion.slice(trimmedPrefix.length)
    }
  }

  // Avoid repeating the current line's suffix if the model echoed it
  const suffix = context.currentLine.substring(context.cursorPosition.column).trimEnd()
  if (suffix.length > 0 && suggestion.endsWith(suffix)) {
    suggestion = suggestion.slice(0, suggestion.length - suffix.length)
  }

  return suggestion
}

// Helper functions for code analysis
function detectLanguage(content: string, fileName?: string, explicitLanguage?: string): string {
  if (fileName) {
    const baseName = fileName.split("/").pop()?.toLowerCase() ?? ""
    if (baseName === "dockerfile") return "Dockerfile"
    if (baseName === "makefile") return "Makefile"
    if (baseName === ".env" || baseName.startsWith(".env.")) return "Dotenv"

    const ext = baseName.includes(".") ? baseName.split(".").pop()?.toLowerCase() : undefined
    const extMap: Record<string, string> = {
      ts: "TypeScript",
      tsx: "TypeScript (TSX)",
      js: "JavaScript",
      jsx: "JavaScript (JSX)",
      mjs: "JavaScript",
      cjs: "JavaScript",
      py: "Python",
      python: "Python",
      java: "Java",
      go: "Go",
      rs: "Rust",
      php: "PHP",
      c: "C",
      cpp: "C++",
      cs: "C#",
      rb: "Ruby",
      sh: "Shell",
      bash: "Shell",
      sql: "SQL",
      html: "HTML",
      htm: "HTML",
      css: "CSS",
      scss: "SCSS",
      json: "JSON",
      vue: "Vue",
      svelte: "Svelte",
      md: "Markdown",
      yaml: "YAML",
      yml: "YAML",
    }
    if (ext && extMap[ext]) return extMap[ext]
  }

  if (explicitLanguage && explicitLanguage !== "plaintext") {
    const langMap: Record<string, string> = {
      typescript: "TypeScript",
      javascript: "JavaScript",
      python: "Python",
      java: "Java",
      go: "Go",
      rust: "Rust",
      php: "PHP",
      cpp: "C++",
      c: "C",
      csharp: "C#",
      ruby: "Ruby",
      shell: "Shell",
      sql: "SQL",
      html: "HTML",
      css: "CSS",
      scss: "SCSS",
      json: "JSON",
    }
    if (langMap[explicitLanguage.toLowerCase()]) {
      return langMap[explicitLanguage.toLowerCase()]
    }
  }

  // Content-based fallback detection
  if (content.includes("interface ") || /:\s*(string|number|boolean|unknown|any)\b/.test(content)) {
    return "TypeScript"
  }
  if (/^\s*(def |class |from .+ import |import )/m.test(content)) return "Python"
  if (content.includes("func ") || content.includes("package ")) return "Go"

  return "JavaScript"
}

function detectFramework(content: string): string {
  if (content.includes("next/") || content.includes("NextRequest") || content.includes("NextResponse")) {
    return "Next.js"
  }
  if (content.includes("import React") || content.includes("from \"react\"") || content.includes("from 'react'") || content.includes("useState")) {
    return "React"
  }
  if (content.includes("import Vue") || content.includes("<template>")) return "Vue"
  if (content.includes("@angular/") || content.includes("@Component")) return "Angular"
  if (content.includes("from \"hono\"") || content.includes("from 'hono'")) return "Hono"
  if (content.includes("express")) return "Express"

  return "None"
}

function detectInFunction(lines: string[], currentLine: number): boolean {
  for (let i = currentLine - 1; i >= 0; i--) {
    const line = lines[i]
    if (line?.match(/^\s*(async\s+)?(function|def|const\s+\w+\s*=|let\s+\w+\s*=)/)) return true
    if (line?.match(/^\s*}/)) break
  }
  return false
}

function detectInClass(lines: string[], currentLine: number): boolean {
  for (let i = currentLine - 1; i >= 0; i--) {
    const line = lines[i]
    if (line?.match(/^\s*(export\s+)?(class|interface)\s+/)) return true
  }
  return false
}

function detectAfterComment(line: string, column: number): boolean {
  const beforeCursor = line.substring(0, column)
  return /\/\/.*$/.test(beforeCursor) || /#.*$/.test(beforeCursor)
}

function detectIncompletePatterns(line: string, column: number): string[] {
  const beforeCursor = line.substring(0, column)
  const patterns: string[] = []

  if (/^\s*(if|while|for)\s*\($/.test(beforeCursor.trim())) patterns.push("conditional")
  if (/^\s*(function|def)\s*/.test(beforeCursor.trim())) patterns.push("function")
  if (/\{\s*$/.test(beforeCursor)) patterns.push("object")
  if (/\[\s*$/.test(beforeCursor)) patterns.push("array")
  if (/=\s*$/.test(beforeCursor)) patterns.push("assignment")
  if (/\.\s*$/.test(beforeCursor)) patterns.push("method-call")

  return patterns
}
