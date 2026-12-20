export const LARGE_FILE_THRESHOLD_CHARS = 50_000;
export const CONTEXT_WINDOW_BEFORE_CHARS = 32_000;
export const CONTEXT_WINDOW_AFTER_CHARS = 12_000;
export const DEFAULT_CACHE_MAX_ENTRIES = 50;
export const DEFAULT_CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes

export interface ExtractedCompletionWindow {
  content: string;
  cursorLine: number;
  cursorColumn: number;
  sliced: boolean;
}

/**
 * Extracts a bounded syntax-friendly line window around the cursor for files larger than
 * 50,000 characters while preserving exact 0-based cursorLine and cursorColumn offsets.
 */
export function extractCompletionContextWindow(
  fileContent: string,
  cursorLine0: number,
  cursorColumn0: number,
  thresholdChars: number = LARGE_FILE_THRESHOLD_CHARS
): ExtractedCompletionWindow {
  const safeInputLine = Math.max(0, Math.floor(cursorLine0));
  const safeInputCol = Math.max(0, Math.floor(cursorColumn0));

  if (fileContent.length <= thresholdChars) {
    const lines = fileContent.split("\n");
    const clampedLine = Math.min(safeInputLine, Math.max(0, lines.length - 1));
    const currentLine = lines[clampedLine] ?? "";
    return {
      content: fileContent,
      cursorLine: clampedLine,
      cursorColumn: Math.min(safeInputCol, currentLine.length),
      sliced: false,
    };
  }

  const lines = fileContent.split("\n");
  const targetLine = Math.min(safeInputLine, Math.max(0, lines.length - 1));
  const rawCurrentLine = lines[targetLine] ?? "";
  const clampedCol = Math.min(safeInputCol, rawCurrentLine.length);

  // Handle single ultra-long lines (e.g., minified files) safely around the cursor
  if (rawCurrentLine.length > CONTEXT_WINDOW_BEFORE_CHARS + CONTEXT_WINDOW_AFTER_CHARS) {
    const sliceStart = Math.max(0, clampedCol - Math.floor(CONTEXT_WINDOW_BEFORE_CHARS / 2));
    const sliceEnd = Math.min(
      rawCurrentLine.length,
      clampedCol + Math.floor(CONTEXT_WINDOW_AFTER_CHARS / 2)
    );
    return {
      content: rawCurrentLine.slice(sliceStart, sliceEnd),
      cursorLine: 0,
      cursorColumn: clampedCol - sliceStart,
      sliced: true,
    };
  }

  // Collect complete lines backward from targetLine within budget
  let beforeChars = rawCurrentLine.length;
  let startLineIdx = targetLine;
  while (startLineIdx > 0) {
    const prevLineLen = lines[startLineIdx - 1].length + 1; // +1 for '\n'
    if (beforeChars + prevLineLen > CONTEXT_WINDOW_BEFORE_CHARS) {
      break;
    }
    beforeChars += prevLineLen;
    startLineIdx -= 1;
  }

  // Collect complete lines forward from targetLine + 1 within budget
  let afterChars = 0;
  let endLineIdx = targetLine;
  while (endLineIdx < lines.length - 1) {
    const nextLineLen = lines[endLineIdx + 1].length + 1;
    if (afterChars + nextLineLen > CONTEXT_WINDOW_AFTER_CHARS) {
      break;
    }
    afterChars += nextLineLen;
    endLineIdx += 1;
  }

  const slicedContent = lines.slice(startLineIdx, endLineIdx + 1).join("\n");
  return {
    content: slicedContent,
    cursorLine: targetLine - startLineIdx,
    cursorColumn: clampedCol,
    sliced: true,
  };
}

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export interface CacheKeyInput {
  playgroundId: string;
  filePath: string;
  language: string;
  suggestionType: string;
  fileContent: string;
  cursorLine: number; // 0-based
  cursorColumn: number; // 0-based
}

/**
 * Builds an isolated deterministic cache key incorporating project, canonical file path,
 * language, suggestion type, cursor coordinates, and local surrounding context fingerprint.
 */
export function buildCompletionCacheKey(input: CacheKeyInput): string {
  const lines = input.fileContent.split("\n");
  const safeLine = Math.max(0, Math.min(input.cursorLine, Math.max(0, lines.length - 1)));
  const currentLine = lines[safeLine] ?? "";
  const safeCol = Math.max(0, Math.min(input.cursorColumn, currentLine.length));

  const startLine = Math.max(0, safeLine - 30);
  const endLine = Math.min(lines.length, safeLine + 12);
  const surroundingLines = [
    ...lines.slice(startLine, safeLine),
    `${currentLine.slice(0, safeCol)}<CURSOR>${currentLine.slice(safeCol)}`,
    ...lines.slice(safeLine + 1, endLine),
  ].join("\n");

  const contextDigest = fnv1aHash(surroundingLines);
  const fullLengthDigest = fnv1aHash(`${input.fileContent.length}:${surroundingLines.slice(-2500)}`);

  return [
    `pg=${input.playgroundId || "_"}`,
    `path=${input.filePath || "_"}`,
    `lang=${input.language || "_"}`,
    `type=${input.suggestionType || "completion"}`,
    `pos=${safeLine}:${safeCol}`,
    `ctx=${contextDigest}:${fullLengthDigest}`,
  ].join("|");
}

export interface CachedSuggestionValue {
  suggestion: string;
  position: { line: number; column: number }; // 1-based Monaco cursor position
}

interface InternalCacheEntry {
  value: CachedSuggestionValue;
  expiresAt: number;
}

export interface CompletionLRUCache {
  get: (key: string, nowMs?: number) => CachedSuggestionValue | null;
  set: (key: string, value: CachedSuggestionValue, nowMs?: number) => void;
  clear: () => void;
  size: () => number;
}

/**
 * Bounded in-memory LRU cache with TTL expiration. Never persists to browser storage.
 */
export function createCompletionLRUCache(
  options: { maxEntries?: number; ttlMs?: number } = {}
): CompletionLRUCache {
  const maxEntries = options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES;
  const ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const store = new Map<string, InternalCacheEntry>();

  const get = (key: string, nowMs: number = Date.now()): CachedSuggestionValue | null => {
    const entry = store.get(key);
    if (!entry) return null;

    if (entry.expiresAt <= nowMs) {
      store.delete(key);
      return null;
    }

    // Refresh recency (Map iteration order keeps oldest entries first)
    store.delete(key);
    store.set(key, entry);
    return entry.value;
  };

  const set = (
    key: string,
    value: CachedSuggestionValue,
    nowMs: number = Date.now()
  ): void => {
    const trimmed = value.suggestion.trim();
    if (!trimmed || value.suggestion.startsWith("// AI suggestion unavailable")) {
      return;
    }

    if (store.has(key)) {
      store.delete(key);
    } else if (store.size >= maxEntries) {
      const oldestKey = store.keys().next().value;
      if (oldestKey !== undefined) {
        store.delete(oldestKey);
      }
    }

    store.set(key, {
      value,
      expiresAt: nowMs + ttlMs,
    });
  };

  const clear = () => {
    store.clear();
  };

  const size = () => store.size;

  return { get, set, clear, size };
}
