import { type NextRequest, NextResponse } from "next/server"

const isDev = process.env.NODE_ENV !== "production"

const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions"
const GROQ_MODEL = "openai/gpt-oss-120b"
const GROQ_TIMEOUT_MS = 15000
const MAX_COMPLETION_TOKENS = 512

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
    let body: CodeSuggestionRequest
    try {
      body = await request.json()
    } catch {
      logFailure("validation", 400, "Malformed JSON request body")
      return NextResponse.json(
        { error: "Invalid JSON request body", stage: "validation" },
        { status: 400 },
      )
    }

    const { fileContent, cursorLine, cursorColumn, suggestionType, fileName, language } = body

    // Validate input (allow empty fileContent string for new files)
    if (
      typeof fileContent !== "string" ||
      typeof cursorLine !== "number" ||
      !Number.isFinite(cursorLine) ||
      cursorLine < 0 ||
      typeof cursorColumn !== "number" ||
      !Number.isFinite(cursorColumn) ||
      cursorColumn < 0 ||
      typeof suggestionType !== "string" ||
      !suggestionType.trim()
    ) {
      logFailure("validation", 400, "Invalid input parameters")
      return NextResponse.json(
        { error: "Invalid input parameters", stage: "validation" },
        { status: 400 },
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
      return NextResponse.json(
        { error: result.error, stage: result.stage },
        { status: result.status },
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
  | { ok: false; status: number; stage: string; error: string }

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
      error: "AI service is not configured (GROQ_API_KEY is missing)",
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
      let providerError = `Groq API responded with status ${response.status}`
      try {
        const errJson = await response.json()
        if (errJson?.error?.message) {
          providerError = `Groq API error (${response.status}): ${errJson.error.message}`
        }
      } catch {
        // Ignore JSON parse error on error body
      }

      const mappedStatus = response.status === 429 ? 429 : 502
      return {
        ok: false,
        status: mappedStatus,
        stage: "provider-request",
        error: providerError,
      }
    }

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
        error: isTimeout ? "AI request timed out" : "AI request aborted",
      }
    }

    const message = error instanceof Error ? error.message : "Failed to reach AI provider"
    return {
      ok: false,
      status: 502,
      stage: "provider-request",
      error: message,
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
    const ext = fileName.split(".").pop()?.toLowerCase()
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
