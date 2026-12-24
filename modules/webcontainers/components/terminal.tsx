"use client";

import React, { useEffect, useRef, useState, useCallback, forwardRef, useImperativeHandle } from "react";
import type { Terminal as XTermInstance, IDisposable } from "xterm";
import type { FitAddon as FitAddonInstance } from "xterm-addon-fit";
import type { SearchAddon as SearchAddonInstance } from "xterm-addon-search";
import "xterm/css/xterm.css";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Search, Copy, Trash2, Download, PanelBottomClose } from "lucide-react";
import { cn } from "@/lib/utils";
import { sanitizeTerminalCommand } from "@/modules/playground/lib/ai-chat-utils";
import {
  applyTerminalLineEdit,
  buildTerminalHelpLines,
  formatTerminalPrompt,
  parseTerminalCommandLine,
  resolveTerminalPath,
  toWebContainerRelativePath,
} from "@/modules/webcontainers/lib/terminal-utils";
import { webContainerManager, type TrackedProcess } from "@/modules/webcontainers/lib/webcontainer-manager";

interface TerminalProps {
  webcontainerUrl?: string;
  playgroundId?: string;
  sessionId?: number;
  isVisible?: boolean;
  className?: string;
  theme?: "dark" | "light";
  onHideTerminal?: () => void;
  webContainerInstance?: {
    fs?: {
      readdir?: (path: string) => Promise<unknown[]>;
    };
    spawn: (
      cmd: string,
      args: string[],
      options?: { cwd?: string; terminal?: { cols: number; rows: number } }
    ) => Promise<TrackedProcess & { output: ReadableStream<string>; exit: Promise<number> }>;
  } | null;
}

export interface TerminalRef {
  writeToTerminal: (data: string, targetSessionId?: number) => void;
  clearTerminal: () => void;
  focusTerminal: () => void;
  fitTerminal: () => void;
  insertCommand: (command: string) => boolean;
}

const TERMINAL_THEMES = {
  dark: {
    background: "#09090B",
    foreground: "#FAFAFA",
    cursor: "#FAFAFA",
    cursorAccent: "#09090B",
    selection: "#27272A",
    black: "#18181B",
    red: "#EF4444",
    green: "#22C55E",
    yellow: "#EAB308",
    blue: "#3B82F6",
    magenta: "#A855F7",
    cyan: "#06B6D4",
    white: "#F4F4F5",
    brightBlack: "#3F3F46",
    brightRed: "#F87171",
    brightGreen: "#4ADE80",
    brightYellow: "#FDE047",
    brightBlue: "#60A5FA",
    brightMagenta: "#C084FC",
    brightCyan: "#22D3EE",
    brightWhite: "#FFFFFF",
  },
  light: {
    background: "#FFFFFF",
    foreground: "#18181B",
    cursor: "#18181B",
    cursorAccent: "#FFFFFF",
    selection: "#E4E4E7",
    black: "#18181B",
    red: "#DC2626",
    green: "#16A34A",
    yellow: "#CA8A04",
    blue: "#2563EB",
    magenta: "#9333EA",
    cyan: "#0891B2",
    white: "#F4F4F5",
    brightBlack: "#71717A",
    brightRed: "#EF4444",
    brightGreen: "#22C55E",
    brightYellow: "#EAB308",
    brightBlue: "#3B82F6",
    brightMagenta: "#A855F7",
    brightCyan: "#06B6D4",
    brightWhite: "#FAFAFA",
  },
} as const;

const TerminalComponent = forwardRef<TerminalRef, TerminalProps>(({
  playgroundId = "",
  sessionId = 0,
  isVisible = true,
  className,
  theme = "dark",
  onHideTerminal,
  webContainerInstance,
}, ref) => {
  const terminalRef = useRef<HTMLDivElement>(null);
  const term = useRef<XTermInstance | null>(null);
  const fitAddon = useRef<FitAddonInstance | null>(null);
  const searchAddon = useRef<SearchAddonInstance | null>(null);
  const onDataDisposable = useRef<IDisposable | null>(null);
  const pendingWritesRef = useRef<string[]>([]);
  const mountedRef = useRef(true);
  const fitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [showSearch, setShowSearch] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const isConnected = Boolean(webContainerInstance);

  // Refs holding latest props so the single xterm instance never needs recreation
  const instanceRef = useRef(webContainerInstance);
  const playgroundIdRef = useRef(playgroundId);
  const sessionIdRef = useRef(sessionId);
  const connectedBannerKeyRef = useRef<string>("");

  // Command line state
  const currentLine = useRef<string>("");
  const cursorPosition = useRef<number>(0);
  const currentCwdRef = useRef<string>("/");
  const commandHistory = useRef<string[]>([]);
  const historyIndex = useRef<number>(-1);
  const currentProcess = useRef<{ proc: TrackedProcess; sessionId: number } | null>(null);

  useEffect(() => {
    instanceRef.current = webContainerInstance;
  }, [webContainerInstance]);

  useEffect(() => {
    playgroundIdRef.current = playgroundId;
  }, [playgroundId]);

  useEffect(() => {
    sessionIdRef.current = sessionId;
  }, [sessionId]);

  const scheduleFit = useCallback((delayMs = 50) => {
    if (fitTimerRef.current) {
      clearTimeout(fitTimerRef.current);
    }
    fitTimerRef.current = setTimeout(() => {
      fitTimerRef.current = null;
      const el = terminalRef.current;
      if (!mountedRef.current || !fitAddon.current || !el) return;
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        try {
          fitAddon.current.fit();
        } catch {
          // Ignore fit errors while container is hidden
        }
      }
    }, delayMs);
  }, []);

  const redrawPromptLine = useCallback(
    (prevLength: number, nextLine: string, nextCursor: number) => {
      const activeTerm = term.current;
      if (!activeTerm) return;
      const prompt = formatTerminalPrompt(currentCwdRef.current);
      const clearWidth = Math.max(prevLength, nextLine.length);
      activeTerm.write("\r" + prompt + " ".repeat(clearWidth) + "\r" + prompt + nextLine);
      const moveLeft = nextLine.length - nextCursor;
      if (moveLeft > 0) {
        activeTerm.write(`\x1b[${moveLeft}D`);
      }
    },
    []
  );

  const writePrompt = useCallback(() => {
    if (term.current && mountedRef.current) {
      const prompt = formatTerminalPrompt(currentCwdRef.current);
      term.current.write(`\r\n${prompt}`);
      currentLine.current = "";
      cursorPosition.current = 0;
    }
  }, []);

  const clearTerminal = useCallback(() => {
    if (term.current && mountedRef.current) {
      term.current.clear();
      term.current.writeln("🚀 WebContainer Terminal");
      writePrompt();
    }
  }, [writePrompt]);

  useImperativeHandle(ref, () => ({
    writeToTerminal: (data: string, targetSessionId?: number) => {
      if (!mountedRef.current) return;
      if (typeof targetSessionId === "number" && targetSessionId !== sessionIdRef.current) {
        return;
      }
      if (!term.current) {
        if (pendingWritesRef.current.length < 200) {
          pendingWritesRef.current.push(data);
        }
        return;
      }
      term.current.write(data);
    },
    clearTerminal,
    focusTerminal: () => {
      term.current?.focus();
    },
    fitTerminal: () => {
      scheduleFit(20);
    },
    insertCommand: (command: string) => {
      if (!mountedRef.current || !term.current) {
        return false;
      }
      const sanitized = sanitizeTerminalCommand(command);
      if (!sanitized.ok) {
        return false;
      }

      const prevLength = currentLine.current.length;
      currentLine.current = sanitized.command;
      cursorPosition.current = sanitized.command.length;
      historyIndex.current = -1;
      redrawPromptLine(prevLength, sanitized.command, sanitized.command.length);
      term.current.focus();
      return true;
    },
  }), [clearTerminal, redrawPromptLine, scheduleFit]);

  const executeCommand = useCallback(async (command: string) => {
    const activeTerm = term.current;
    const activeInstance = instanceRef.current;
    const activeSessionId = sessionIdRef.current;

    if (!activeTerm) return;

    const trimmed = command.trim();
    if (trimmed && commandHistory.current[commandHistory.current.length - 1] !== trimmed) {
      commandHistory.current.push(trimmed);
    }
    historyIndex.current = -1;

    if (!trimmed) {
      writePrompt();
      return;
    }

    if (trimmed === "clear") {
      activeTerm.clear();
      writePrompt();
      return;
    }

    if (trimmed === "history") {
      activeTerm.writeln("");
      commandHistory.current.forEach((cmd, index) => {
        activeTerm.writeln(`  ${index + 1}  ${cmd}`);
      });
      writePrompt();
      return;
    }

    if (trimmed === "help") {
      activeTerm.writeln("");
      for (const line of buildTerminalHelpLines()) {
        activeTerm.writeln(line);
      }
      writePrompt();
      return;
    }

    const parsed = parseTerminalCommandLine(trimmed);
    if (!parsed.ok) {
      activeTerm.writeln(`\r\n${parsed.error}`);
      writePrompt();
      return;
    }

    const parts = parsed.args;
    if (parts.length === 0) {
      writePrompt();
      return;
    }

    const [cmd, ...args] = parts;

    if (cmd === "pwd") {
      activeTerm.writeln(`\r\n${currentCwdRef.current}`);
      writePrompt();
      return;
    }

    if (cmd === "cd") {
      if (!activeInstance) {
        activeTerm.writeln("\r\nWebContainer is not ready yet. Please wait for boot to finish.");
        writePrompt();
        return;
      }

      if (args.length > 1) {
        activeTerm.writeln("\r\ncd: too many arguments");
        writePrompt();
        return;
      }

      const targetArg = args[0];
      const nextCwd = resolveTerminalPath(currentCwdRef.current, targetArg);
      const wcTargetPath = toWebContainerRelativePath(nextCwd);

      if (activeInstance.fs?.readdir) {
        try {
          await activeInstance.fs.readdir(wcTargetPath);
        } catch {
          activeTerm.writeln(`\r\ncd: ${targetArg ?? "/"}: No such directory`);
          writePrompt();
          return;
        }
      }

      currentCwdRef.current = nextCwd;
      writePrompt();
      return;
    }

    if (!activeInstance) {
      activeTerm.writeln("\r\nWebContainer is not ready yet. Please wait for boot to finish.");
      writePrompt();
      return;
    }

    try {
      activeTerm.writeln("");
      const proc = await activeInstance.spawn(cmd, args, {
        cwd: toWebContainerRelativePath(currentCwdRef.current),
        terminal: {
          cols: activeTerm.cols,
          rows: activeTerm.rows,
        },
      });

      if (activeSessionId > 0) {
        webContainerManager.trackProcess(activeSessionId, proc);
      }

      // If project/session changed while spawn was pending, abort this stale process immediately
      if (!mountedRef.current || (activeSessionId > 0 && sessionIdRef.current !== activeSessionId)) {
        try {
          proc.kill();
        } catch {
          // ignore
        }
        return;
      }

      currentProcess.current = { proc, sessionId: activeSessionId };

      const outputDone = proc.output
        .pipeTo(
          new WritableStream({
            write(data) {
              if (
                mountedRef.current &&
                term.current &&
                (activeSessionId === 0 || sessionIdRef.current === activeSessionId)
              ) {
                term.current.write(data);
              }
            },
          })
        )
        .catch(() => {});

      await Promise.allSettled([proc.exit, outputDone]);

      if (currentProcess.current?.proc === proc) {
        currentProcess.current = null;
      }
      if (activeSessionId > 0) {
        webContainerManager.untrackProcess(activeSessionId, proc);
      }

      if (
        mountedRef.current &&
        (activeSessionId === 0 || sessionIdRef.current === activeSessionId)
      ) {
        writePrompt();
      }
    } catch {
      if (
        mountedRef.current &&
        term.current &&
        (activeSessionId === 0 || sessionIdRef.current === activeSessionId)
      ) {
        term.current.writeln(`\r\nCommand not found: ${cmd}`);
        writePrompt();
      }
      currentProcess.current = null;
    }
  }, [writePrompt]);

  const executeCommandRef = useRef(executeCommand);
  useEffect(() => {
    executeCommandRef.current = executeCommand;
  }, [executeCommand]);

  const writePromptRef = useRef(writePrompt);
  useEffect(() => {
    writePromptRef.current = writePrompt;
  }, [writePrompt]);

  const handleTerminalInput = useCallback((data: string) => {
    if (!term.current) return;

    if (data === "\r") {
      void executeCommandRef.current(currentLine.current);
      return;
    }

    if (data === "\u0003") {
      if (currentProcess.current) {
        try {
          currentProcess.current.proc.kill();
        } catch {
          // ignore
        }
        currentProcess.current = null;
      }
      term.current.writeln("^C");
      writePromptRef.current();
      return;
    }

    if (data === "\u001b[A") {
      if (commandHistory.current.length > 0) {
        const prevLength = currentLine.current.length;
        if (historyIndex.current === -1) {
          historyIndex.current = commandHistory.current.length - 1;
        } else if (historyIndex.current > 0) {
          historyIndex.current -= 1;
        }
        const historyCommand = commandHistory.current[historyIndex.current];
        currentLine.current = historyCommand;
        cursorPosition.current = historyCommand.length;
        redrawPromptLine(prevLength, historyCommand, historyCommand.length);
      }
      return;
    }

    if (data === "\u001b[B") {
      if (historyIndex.current !== -1) {
        const prevLength = currentLine.current.length;
        if (historyIndex.current < commandHistory.current.length - 1) {
          historyIndex.current += 1;
          const historyCommand = commandHistory.current[historyIndex.current];
          currentLine.current = historyCommand;
          cursorPosition.current = historyCommand.length;
          redrawPromptLine(prevLength, historyCommand, historyCommand.length);
        } else {
          historyIndex.current = -1;
          currentLine.current = "";
          cursorPosition.current = 0;
          redrawPromptLine(prevLength, "", 0);
        }
      }
      return;
    }

    const editResult = applyTerminalLineEdit(currentLine.current, cursorPosition.current, data);
    if (!editResult.handled) {
      return;
    }

    const prevLength = currentLine.current.length;
    const lineChanged = editResult.line !== currentLine.current;
    const cursorChanged = editResult.cursor !== cursorPosition.current;
    currentLine.current = editResult.line;
    cursorPosition.current = editResult.cursor;

    if (lineChanged || cursorChanged) {
      redrawPromptLine(prevLength, editResult.line, editResult.cursor);
    }
  }, [redrawPromptLine]);

  // Initialize xterm ONCE per component mount via dynamic browser-only imports
  // so SSR never evaluates xterm's UMD `self` global; never recreate when instance/theme changes.
  useEffect(() => {
    mountedRef.current = true;
    const container = terminalRef.current;
    if (!container || term.current) return;

    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;
    const themeRef = { current: theme };

    void Promise.all([
      import("xterm"),
      import("xterm-addon-fit"),
      import("xterm-addon-web-links"),
      import("xterm-addon-search"),
    ])
      .then(([{ Terminal }, { FitAddon }, { WebLinksAddon }, { SearchAddon }]) => {
        if (cancelled || !mountedRef.current || !terminalRef.current || term.current) {
          return;
        }

        const terminal = new Terminal({
          cursorBlink: true,
          fontFamily: '"Fira Code", "JetBrains Mono", "Consolas", monospace',
          fontSize: 14,
          lineHeight: 1.2,
          letterSpacing: 0,
          theme: TERMINAL_THEMES[themeRef.current],
          allowTransparency: false,
          convertEol: true,
          scrollback: 1000,
          tabStopWidth: 4,
        });

        const fitAddonInstance = new FitAddon();
        const webLinksAddon = new WebLinksAddon();
        const searchAddonInstance = new SearchAddon();

        terminal.loadAddon(fitAddonInstance);
        terminal.loadAddon(webLinksAddon);
        terminal.loadAddon(searchAddonInstance);

        terminal.open(terminalRef.current);

        fitAddon.current = fitAddonInstance;
        searchAddon.current = searchAddonInstance;
        term.current = terminal;

        onDataDisposable.current = terminal.onData(handleTerminalInput);

        terminal.writeln("🚀 WebContainer Terminal");
        terminal.writeln("Type 'help' for available commands");
        if (pendingWritesRef.current.length > 0) {
          const queued = pendingWritesRef.current.splice(0, pendingWritesRef.current.length);
          for (const chunk of queued) {
            terminal.write(chunk);
          }
        }
        writePromptRef.current();
        scheduleFit(100);

        resizeObserver = new ResizeObserver(() => {
          scheduleFit(60);
        });
        resizeObserver.observe(terminalRef.current);
      })
      .catch((error) => {
        console.error("Failed to load xterm terminal modules:", error);
      });

    return () => {
      cancelled = true;
      mountedRef.current = false;
      resizeObserver?.disconnect();
      if (fitTimerRef.current) {
        clearTimeout(fitTimerRef.current);
        fitTimerRef.current = null;
      }
      onDataDisposable.current?.dispose();
      onDataDisposable.current = null;
      pendingWritesRef.current = [];

      if (currentProcess.current) {
        try {
          currentProcess.current.proc.kill();
        } catch {
          // ignore
        }
        currentProcess.current = null;
      }

      if (term.current) {
        term.current.dispose();
        term.current = null;
      }
      fitAddon.current = null;
      searchAddon.current = null;
    };
    // theme updates are applied in the dedicated effect below without recreating xterm
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [handleTerminalInput, scheduleFit]);

  // Update terminal colors without recreating xterm when theme changes
  useEffect(() => {
    if (term.current) {
      term.current.options.theme = TERMINAL_THEMES[theme];
    }
  }, [theme]);

  // Refit terminal cleanly when preview becomes visible again
  useEffect(() => {
    if (isVisible) {
      scheduleFit(40);
    }
  }, [isVisible, scheduleFit]);

  // Reset terminal session output & kill stale process when switching to a different project
  const lastPlaygroundRef = useRef<string>(playgroundId);
  useEffect(() => {
    if (lastPlaygroundRef.current && playgroundId && lastPlaygroundRef.current !== playgroundId) {
      if (currentProcess.current) {
        try {
          currentProcess.current.proc.kill();
        } catch {
          // ignore
        }
        currentProcess.current = null;
      }
      connectedBannerKeyRef.current = "";
      currentCwdRef.current = "/";
      commandHistory.current = [];
      historyIndex.current = -1;
      if (term.current) {
        term.current.clear();
        term.current.writeln("🚀 WebContainer Terminal");
        term.current.writeln("Type 'help' for available commands");
        writePromptRef.current();
      }
    }
    lastPlaygroundRef.current = playgroundId;
  }, [playgroundId]);

  // Log readiness once per project session when WebContainer becomes available
  useEffect(() => {
    if (!webContainerInstance || !term.current) return;
    const key = `${playgroundId}:${sessionId}`;
    if (connectedBannerKeyRef.current === key) return;
    connectedBannerKeyRef.current = key;
    term.current.writeln("✅ Connected to WebContainer");
    writePromptRef.current();
  }, [webContainerInstance, playgroundId, sessionId]);

  const copyTerminalContent = useCallback(async () => {
    if (term.current) {
      const content = term.current.getSelection();
      if (content) {
        try {
          await navigator.clipboard.writeText(content);
        } catch (error) {
          console.error("Failed to copy to clipboard:", error);
        }
      }
    }
  }, []);

  const downloadTerminalLog = useCallback(() => {
    if (term.current) {
      const buffer = term.current.buffer.active;
      let content = "";

      for (let i = 0; i < buffer.length; i++) {
        const line = buffer.getLine(i);
        if (line) {
          content += line.translateToString(true) + "\n";
        }
      }

      const blob = new Blob([content], { type: "text/plain" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `terminal-log-${new Date().toISOString().slice(0, 19)}.txt`;
      a.click();
      URL.revokeObjectURL(url);
    }
  }, []);

  const searchInTerminal = useCallback((query: string) => {
    if (searchAddon.current && query) {
      searchAddon.current.findNext(query);
    }
  }, []);

  return (
    <div className={cn("flex flex-col h-full bg-background border rounded-lg overflow-hidden", className)}>
      {/* Terminal Header */}
      <div className="flex min-w-0 items-center justify-between gap-2 border-b bg-muted/50 px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex shrink-0 gap-1">
            <div className="w-3 h-3 rounded-full bg-red-500"></div>
            <div className="w-3 h-3 rounded-full bg-yellow-500"></div>
            <div className="w-3 h-3 rounded-full bg-green-500"></div>
          </div>
          <span className="truncate whitespace-nowrap text-sm font-medium">WebContainer Terminal</span>
          {isConnected && (
            <div className="flex shrink-0 items-center gap-1">
              <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse"></div>
              <span className="hidden text-xs text-muted-foreground sm:inline">Connected</span>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {showSearch && (
            <div className="flex items-center gap-2">
              <Input
                placeholder="Search..."
                value={searchTerm}
                onChange={(e) => {
                  setSearchTerm(e.target.value);
                  searchInTerminal(e.target.value);
                }}
                className="h-6 w-32 text-xs"
              />
            </div>
          )}

          <Button
            variant="ghost"
            size="sm"
            onClick={() => setShowSearch(!showSearch)}
            className="h-6 w-6 p-0"
          >
            <Search className="h-3 w-3" />
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={copyTerminalContent}
            className="h-6 w-6 p-0"
          >
            <Copy className="h-3 w-3" />
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={downloadTerminalLog}
            className="h-6 w-6 p-0"
          >
            <Download className="h-3 w-3" />
          </Button>

          <Button
            variant="ghost"
            size="sm"
            onClick={clearTerminal}
            className="h-6 w-6 p-0"
            title="Clear terminal"
            aria-label="Clear terminal"
          >
            <Trash2 className="h-3 w-3" />
          </Button>

          {onHideTerminal && (
            <Button
              variant="ghost"
              size="sm"
              onClick={onHideTerminal}
              className="h-6 w-6 p-0"
              title="Hide terminal"
              aria-label="Hide terminal"
            >
              <PanelBottomClose className="h-3 w-3" />
            </Button>
          )}
        </div>
      </div>

      {/* Terminal Content */}
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
        <div
          ref={terminalRef}
          className="absolute inset-0 p-2"
          style={{
            background: TERMINAL_THEMES[theme].background,
          }}
        />
      </div>
    </div>
  );
});

TerminalComponent.displayName = "TerminalComponent";

export default TerminalComponent;
