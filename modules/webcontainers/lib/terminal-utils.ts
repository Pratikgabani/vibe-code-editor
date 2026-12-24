export type CommandParseResult =
  | { ok: true; args: string[] }
  | { ok: false; error: string };

/**
 * Parses a command line supporting single quotes, double quotes, spaces inside quotes,
 * concatenated quoted segments (e.g. key="a b"), and backslash escapes outside single quotes.
 * Rejects unclosed quotes and trailing escape characters explicitly instead of corrupting args.
 */
export function parseTerminalCommandLine(input: string): CommandParseResult {
  const args: string[] = [];
  let current = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;
  let escaping = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (escaping) {
      current += ch;
      inToken = true;
      escaping = false;
      continue;
    }

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === "\\") {
      escaping = true;
      inToken = true;
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      inToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        args.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (escaping) {
    return { ok: false, error: "Syntax error: trailing backslash escape." };
  }

  if (quote !== null) {
    return { ok: false, error: `Syntax error: unclosed ${quote === '"' ? "double" : "single"} quote.` };
  }

  if (inToken) {
    args.push(current);
  }

  return { ok: true, args };
}

/**
 * Resolves a terminal `cd` target relative to `currentCwd` using normalized POSIX paths.
 * Clamps `..` traversal strictly at workspace root `/` so paths cannot escape the project.
 */
export function resolveTerminalPath(currentCwd: string, rawTarget?: string): string {
  const target = rawTarget?.trim() ?? "";
  if (!target || target === "/" || target === "~") {
    return "/";
  }

  const normalizedInput = target.replace(/\\/g, "/");
  const baseSegments = normalizedInput.startsWith("/")
    ? []
    : currentCwd
        .replace(/\\/g, "/")
        .split("/")
        .filter((seg) => seg.length > 0 && seg !== ".");

  const targetSegments = normalizedInput.split("/");
  const resolved = [...baseSegments];

  for (const seg of targetSegments) {
    if (!seg || seg === ".") {
      continue;
    }
    if (seg === "..") {
      if (resolved.length > 0) {
        resolved.pop();
      }
      continue;
    }
    resolved.push(seg);
  }

  return resolved.length === 0 ? "/" : `/${resolved.join("/")}`;
}

/**
 * Converts a normalized workspace path (`/` or `/src/components`) to the relative
 * path format expected by WebContainer `SpawnOptions.cwd` and `fs.readdir`.
 */
export function toWebContainerRelativePath(cwd: string): string {
  const cleaned = cwd
    .replace(/\\/g, "/")
    .split("/")
    .filter((seg) => seg.length > 0 && seg !== ".");
  return cleaned.length === 0 ? "." : cleaned.join("/");
}

/**
 * Formats the interactive terminal prompt to mirror the active working directory.
 */
export function formatTerminalPrompt(cwd: string): string {
  const rel = toWebContainerRelativePath(cwd);
  return rel === "." ? "$ " : `${rel} $ `;
}

export interface LineEditResult {
  handled: boolean;
  line: string;
  cursor: number;
}

function isPrintableTerminalInput(data: string): boolean {
  if (data.length === 0) return false;
  for (let i = 0; i < data.length; i += 1) {
    const code = data.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return false;
    }
  }
  return true;
}

/**
 * Pure line-editor transition for cursor navigation (Left/Right/Home/End),
 * Backspace, Delete, and mid-line text insertion/paste.
 */
export function applyTerminalLineEdit(
  currentLine: string,
  currentCursor: number,
  data: string
): LineEditResult {
  const safeCursor = Math.max(0, Math.min(currentCursor, currentLine.length));

  switch (data) {
    case "\u001b[D": // Left arrow
      return {
        handled: true,
        line: currentLine,
        cursor: Math.max(0, safeCursor - 1),
      };

    case "\u001b[C": // Right arrow
      return {
        handled: true,
        line: currentLine,
        cursor: Math.min(currentLine.length, safeCursor + 1),
      };

    case "\u001b[H": // Home (xterm)
    case "\u001bOH": // Home (application mode)
    case "\u0001": // Ctrl+A
      return {
        handled: true,
        line: currentLine,
        cursor: 0,
      };

    case "\u001b[F": // End (xterm)
    case "\u001bOF": // End (application mode)
    case "\u0005": // Ctrl+E
      return {
        handled: true,
        line: currentLine,
        cursor: currentLine.length,
      };

    case "\u007F": // Backspace (DEL)
    case "\b": // Backspace (BS)
      if (safeCursor === 0) {
        return { handled: true, line: currentLine, cursor: 0 };
      }
      return {
        handled: true,
        line: currentLine.slice(0, safeCursor - 1) + currentLine.slice(safeCursor),
        cursor: safeCursor - 1,
      };

    case "\u001b[3~": // Delete forward
      if (safeCursor >= currentLine.length) {
        return { handled: true, line: currentLine, cursor: safeCursor };
      }
      return {
        handled: true,
        line: currentLine.slice(0, safeCursor) + currentLine.slice(safeCursor + 1),
        cursor: safeCursor,
      };

    default:
      if (isPrintableTerminalInput(data)) {
        return {
          handled: true,
          line: currentLine.slice(0, safeCursor) + data + currentLine.slice(safeCursor),
          cursor: safeCursor + data.length,
        };
      }
      return { handled: false, line: currentLine, cursor: safeCursor };
  }
}

export function buildTerminalHelpLines(): string[] {
  return [
    "Built-in terminal commands:",
    "  help              Show this help message",
    "  clear             Clear terminal output",
    "  history           Show command history for this session",
    "  pwd               Print current workspace directory",
    "  cd [dir]          Change directory inside workspace root (supports .., ., /, quotes)",
    "",
    "Line editing & shortcuts:",
    "  Left / Right      Move cursor within the current line",
    "  Home / End        Jump to start or end of line (also Ctrl+A / Ctrl+E)",
    "  Backspace / Del   Delete character before or at cursor",
    "  Up / Down         Browse command history",
    "  Ctrl+C            Stop the currently running command",
    "",
    "Delegated WebContainer commands (run via container runtime in current directory):",
    "  ls, cat, mkdir, rm, npm, node, npx, and other installed package scripts",
  ];
}
