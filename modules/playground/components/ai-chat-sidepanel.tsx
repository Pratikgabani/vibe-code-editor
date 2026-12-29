"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Bot,
  Check,
  Copy,
  FileCode2,
  CornerDownLeft,
  Loader2,
  Replace,
  RotateCcw,
  Send,
  Square,
  Terminal as TerminalIcon,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Message,
  MessageContent,
  MessageGroup,
  MessageHeader,
} from "@/components/ui/message";
import { toast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { ChatMessage, MessageEditorTarget } from "@/modules/playground/lib/ai-chat-controller";
import {
  parseChatResponseSegments,
  sanitizeTerminalCommand,
  type ActiveFileChatContext,
  type ApplyCodeInput,
  type ApplyCodeOutcome,
} from "@/modules/playground/lib/ai-chat-utils";
import { ChatMarkdown } from "@/modules/playground/components/chat-markdown";
import type { EditorActiveSnapshot } from "@/modules/playground/components/playground-editor";

interface AIChatSidePanelProps {
  playgroundId: string;
  isOpen: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  isStreaming: boolean;
  error: string | null;
  cooldownUntil: number | null;
  onSendMessage: (
    message: string,
    activeFile?: ActiveFileChatContext,
    editorTarget?: MessageEditorTarget
  ) => Promise<unknown>;
  onStopGeneration: () => void;
  onRetryLastMessage: (
    activeFile?: ActiveFileChatContext,
    editorTarget?: MessageEditorTarget
  ) => Promise<unknown>;
  onClearConversation: () => void;
  onDismissError: () => void;
  getEditorSnapshot: () => EditorActiveSnapshot | null;
  onApplyCode: (request: ApplyCodeInput) => ApplyCodeOutcome;
  onInsertTerminalCommand: (command: string) => void;
  activeFileFallback?: {
    filePath: string;
    fileName: string;
    language: string;
    content: string;
  } | null;
}

const DEFAULT_CHAT_PANEL_WIDTH = 420;
const MIN_CHAT_PANEL_WIDTH = 320;
const MAX_CHAT_PANEL_WIDTH = 900;
const RESIZE_STEP_PX = 24;

function clampChatPanelWidth(width: number, viewportWidth?: number): number {
  const maxByViewport =
    typeof viewportWidth === "number" && viewportWidth > 0
      ? Math.max(MIN_CHAT_PANEL_WIDTH, Math.floor(viewportWidth * 0.85))
      : MAX_CHAT_PANEL_WIDTH;
  const maxWidth = Math.min(MAX_CHAT_PANEL_WIDTH, maxByViewport);
  return Math.max(MIN_CHAT_PANEL_WIDTH, Math.min(maxWidth, Math.round(width)));
}

const STARTER_PROMPTS = [
  "Explain this file and its main responsibilities",
  "Find any bugs or edge cases in this code",
  "Suggest cleaner error handling for this file",
];

function CooldownBanner({
  cooldownUntil,
  error,
  onDismiss,
}: {
  cooldownUntil: number | null;
  error: string;
  onDismiss: () => void;
}) {
  const [tickNow, setTickNow] = useState(() => Date.now());

  useEffect(() => {
    if (!cooldownUntil) return;
    const timer = setInterval(() => setTickNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [cooldownUntil]);

  const remainingSec =
    cooldownUntil && cooldownUntil > tickNow
      ? Math.max(1, Math.ceil((cooldownUntil - tickNow) / 1000))
      : 0;

  return (
    <div
      role="status"
      className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200"
    >
      <span className="min-w-0 flex-1">
        {remainingSec > 0 ? `Rate-limited — wait ${remainingSec}s before retrying.` : error}
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss chat error"
        className="shrink-0 opacity-70 hover:opacity-100"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

export const AIChatSidePanel: React.FC<AIChatSidePanelProps> = ({
  playgroundId,
  isOpen,
  onClose,
  messages,
  isStreaming,
  error,
  cooldownUntil,
  onSendMessage,
  onStopGeneration,
  onRetryLastMessage,
  onClearConversation,
  onDismissError,
  getEditorSnapshot,
  onApplyCode,
  onInsertTerminalCommand,
  activeFileFallback,
}) => {
  const [input, setInput] = useState("");
  const [copiedBlockKey, setCopiedBlockKey] = useState<string | null>(null);
  const [panelWidth, setPanelWidth] = useState<number>(DEFAULT_CHAT_PANEL_WIDTH);
  const [isResizing, setIsResizing] = useState(false);
  const scrollAnchorRef = useRef<HTMLDivElement | null>(null);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragStateRef = useRef<{ startX: number; startWidth: number } | null>(null);

  const stopResizing = useCallback(() => {
    dragStateRef.current = null;
    setIsResizing(false);
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
  }, []);

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStateRef.current = { startX: e.clientX, startWidth: panelWidth };
      setIsResizing(true);
      document.body.style.userSelect = "none";
      document.body.style.cursor = "ew-resize";
    },
    [panelWidth]
  );

  const handleResizePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const nextWidth = clampChatPanelWidth(
        drag.startWidth + (drag.startX - e.clientX),
        window.innerWidth
      );
      setPanelWidth(nextWidth);
    },
    []
  );

  const handleResizePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      stopResizing();
    },
    [stopResizing]
  );

  const handleResizeKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setPanelWidth((prev) => clampChatPanelWidth(prev + RESIZE_STEP_PX, window.innerWidth));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setPanelWidth((prev) => clampChatPanelWidth(prev - RESIZE_STEP_PX, window.innerWidth));
      } else if (e.key === "Home") {
        e.preventDefault();
        setPanelWidth(clampChatPanelWidth(MAX_CHAT_PANEL_WIDTH, window.innerWidth));
      } else if (e.key === "End") {
        e.preventDefault();
        setPanelWidth(MIN_CHAT_PANEL_WIDTH);
      }
    },
    []
  );

  // Re-clamp panel width when the browser viewport shrinks
  useEffect(() => {
    const handleWindowResize = () => {
      setPanelWidth((prev) => clampChatPanelWidth(prev, window.innerWidth));
    };
    window.addEventListener("resize", handleWindowResize);
    return () => window.removeEventListener("resize", handleWindowResize);
  }, []);

  // Auto-scroll smoothly as messages stream
  useEffect(() => {
    if (!isOpen) return;
    scrollAnchorRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [isOpen, messages]);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current) {
        clearTimeout(copiedTimerRef.current);
      }
      stopResizing();
    };
  }, [stopResizing]);

  const buildCurrentContext = (): {
    activeFile?: ActiveFileChatContext;
    editorTarget?: MessageEditorTarget;
  } => {
    const snap = getEditorSnapshot();
    if (snap) {
      return {
        activeFile: {
          filePath: snap.filePath,
          fileName: snap.fileName,
          language: snap.language,
          content: snap.content,
          cursorLine: snap.cursorLine,
          cursorColumn: snap.cursorColumn,
          selectedText: snap.hasSelection ? snap.selectedText : undefined,
        },
        editorTarget: {
          playgroundId: snap.playgroundId,
          fileId: snap.fileId,
          modelUri: snap.modelUri,
        },
      };
    }

    if (activeFileFallback) {
      return {
        activeFile: {
          filePath: activeFileFallback.filePath,
          fileName: activeFileFallback.fileName,
          language: activeFileFallback.language,
          content: activeFileFallback.content,
        },
        editorTarget: {
          playgroundId,
          fileId: activeFileFallback.filePath,
        },
      };
    }

    return {};
  };

  const handleSubmit = async (customText?: string) => {
    const text = (customText ?? input).trim();
    if (!text || isStreaming) return;

    const { activeFile, editorTarget } = buildCurrentContext();
    if (!customText) {
      setInput("");
    }
    await onSendMessage(text, activeFile, editorTarget);
  };

  const handleRetry = async () => {
    if (isStreaming) return;
    const { activeFile, editorTarget } = buildCurrentContext();
    await onRetryLastMessage(activeFile, editorTarget);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleCopy = async (text: string, blockKey: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBlockKey(blockKey);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopiedBlockKey(null), 1500);
    } catch {
      toast.add({ type: "error", title: "Failed to copy to clipboard" });
    }
  };

  const resolveApplyTarget = (msg: ChatMessage): ApplyCodeInput | null => {
    if (msg.editorTarget) {
      return {
        mode: "insert",
        code: "",
        expectedPlaygroundId: msg.editorTarget.playgroundId,
        targetFileId: msg.editorTarget.fileId,
        targetFilePath: msg.contextFilePath,
        targetModelUri: msg.editorTarget.modelUri,
      };
    }

    const currentSnap = getEditorSnapshot();
    if (currentSnap) {
      return {
        mode: "insert",
        code: "",
        expectedPlaygroundId: currentSnap.playgroundId,
        targetFileId: currentSnap.fileId,
        targetFilePath: currentSnap.filePath,
        targetModelUri: currentSnap.modelUri,
      };
    }

    return null;
  };

  const handleApplyBlock = (msg: ChatMessage, code: string, mode: "insert" | "replace") => {
    const baseTarget = resolveApplyTarget(msg);
    if (!baseTarget) {
      toast.add({
        type: "error",
        title: "Open a file in the editor first to apply code.",
      });
      return;
    }

    const outcome = onApplyCode({
      ...baseTarget,
      mode,
      code,
    });

    if (!outcome.ok) {
      toast.add({
        type: "error",
        title: outcome.message,
      });
      return;
    }

    toast.add({
      type: "success",
      title:
        outcome.mode === "replace"
          ? `Replaced selection in ${outcome.fileName}`
          : `Inserted code into ${outcome.fileName}`,
    });
  };

  const displayedFileLabel = activeFileFallback?.filePath || "No active file open";
  const hasActiveFile = Boolean(activeFileFallback);

  return (
    <Sheet
      open={isOpen}
      modal={false}
      disablePointerDismissal
      onOpenChange={(open) => !open && onClose()}
    >
      <SheetContent
        side="right"
        showOverlay={false}
        data-non-modal="true"
        style={
          {
            "--chat-panel-width": `${panelWidth}px`,
          } as React.CSSProperties
        }
        className={cn(
          "flex h-svh w-full flex-col gap-0 border-l border-border p-0 data-[side=right]:sm:w-(--chat-panel-width) data-[side=right]:sm:max-w-(--chat-panel-width)",
          isResizing && "transition-none"
        )}
      >
        {/* Left-edge horizontal resize handle (desktop / sm+) */}
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize AI chat panel"
          aria-valuemin={MIN_CHAT_PANEL_WIDTH}
          aria-valuemax={MAX_CHAT_PANEL_WIDTH}
          aria-valuenow={panelWidth}
          title="Drag to resize (double-click to reset)"
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUp}
          onPointerCancel={handleResizePointerUp}
          onDoubleClick={() => setPanelWidth(DEFAULT_CHAT_PANEL_WIDTH)}
          onKeyDown={handleResizeKeyDown}
          className={cn(
            "group absolute inset-y-0 -left-1 z-20 hidden w-2 cursor-ew-resize touch-none items-center justify-center focus-visible:outline-none sm:flex",
            "before:h-full before:w-px before:bg-transparent before:transition-colors",
            "hover:before:bg-primary focus-visible:before:bg-primary",
            isResizing && "before:bg-primary"
          )}
        />
        <SheetHeader className="border-b px-4 py-3 pr-12">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Bot className="h-4 w-4 shrink-0 text-primary" />
              <SheetTitle className="truncate text-sm font-semibold">
                AI Coding Assistant
              </SheetTitle>
            </div>
            {messages.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs text-muted-foreground"
                onClick={onClearConversation}
                disabled={isStreaming}
                title="Clear conversation"
              >
                <Trash2 className="mr-1 h-3.5 w-3.5" />
                Clear
              </Button>
            )}
          </div>
          <SheetDescription className="sr-only">
            Chat with Groq AI about the active file and insert generated code safely into Monaco.
          </SheetDescription>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
            <Badge
              variant={hasActiveFile ? "secondary" : "outline"}
              className="max-w-full truncate font-mono text-[11px]"
              title={displayedFileLabel}
            >
              <FileCode2 className="mr-1 h-3 w-3 shrink-0" />
              <span className="truncate">{displayedFileLabel}</span>
            </Badge>
          </div>
        </SheetHeader>

        {/* Messages */}
        <ScrollArea className="min-h-0 flex-1 px-4 py-3">
          {messages.length === 0 ? (
            <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-4 text-center">
              <div className="rounded-full bg-muted p-3">
                <Bot className="h-6 w-6 text-muted-foreground" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium">Ask anything about your active file</p>
                <p className="max-w-xs text-xs text-muted-foreground">
                  {hasActiveFile
                    ? `Context will use live code from ${displayedFileLabel}.`
                    : "Open any file to share code context, or ask a general coding question."}
                </p>
              </div>
              <div className="flex w-full max-w-sm flex-col gap-1.5">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={isStreaming}
                    onClick={() => void handleSubmit(prompt)}
                    className="rounded-md border bg-muted/40 px-3 py-2 text-left text-xs transition-colors hover:bg-muted disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <MessageGroup className="gap-4 pb-2">
              {messages.map((msg) => {
                const isUser = msg.role === "user";
                const segments = isUser
                  ? [{ type: "text" as const, text: msg.content }]
                  : parseChatResponseSegments(msg.content);

                const matchesTarget =
                  !msg.editorTarget ||
                  (msg.editorTarget.playgroundId === playgroundId &&
                    msg.editorTarget.fileId === activeFileFallback?.filePath);

                return (
                  <Message key={msg.id} align={isUser ? "end" : "start"}>
                    <MessageContent className={cn(isUser ? "items-end" : "items-start")}>
                      <MessageHeader className="gap-1.5 px-0">
                        {isUser ? (
                          <UserIcon className="h-3 w-3" />
                        ) : (
                          <Bot className="h-3 w-3" />
                        )}
                        <span>{isUser ? "You" : "AI Assistant"}</span>
                        {msg.contextFilePath && isUser && (
                          <span className="max-w-[180px] truncate font-mono text-[10px] opacity-75">
                            ({msg.contextFilePath})
                          </span>
                        )}
                        {msg.contextTruncated && !isUser && (
                          <Badge variant="outline" className="h-4 px-1 text-[10px]">
                            Windowed context
                          </Badge>
                        )}
                      </MessageHeader>

                      <div
                        className={cn(
                          "w-full rounded-lg px-3 py-2 text-xs leading-relaxed",
                          isUser
                            ? "max-w-[85%] bg-primary text-primary-foreground"
                            : "border bg-muted/40 text-foreground"
                        )}
                      >
                        {isUser ? (
                          <p className="whitespace-pre-wrap break-words">{msg.content}</p>
                        ) : (
                          <div className="flex flex-col gap-2.5">
                            {segments.length === 0 && msg.status === "streaming" && (
                              <div className="flex items-center gap-2 text-muted-foreground">
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                <span>Thinking...</span>
                              </div>
                            )}

                            {segments.map((seg, idx) => {
                              const blockKey = `${msg.id}-${idx}`;
                              if (seg.type === "text") {
                                return <ChatMarkdown key={blockKey} text={seg.text} />;
                              }

                              if (seg.isTerminalCommand) {
                                const cmdCheck = sanitizeTerminalCommand(seg.code);
                                return (
                                  <div
                                    key={blockKey}
                                    className="overflow-hidden rounded-md border border-zinc-700 bg-zinc-950 text-zinc-100"
                                  >
                                    <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[11px]">
                                      <span className="flex items-center gap-1.5 font-mono text-zinc-300">
                                        <TerminalIcon className="h-3 w-3 text-emerald-400" />
                                        Terminal suggestion ({seg.language})
                                      </span>
                                      <div className="flex items-center gap-1">
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="sm"
                                          className="h-6 px-1.5 text-[11px] text-zinc-300 hover:bg-zinc-800 hover:text-white"
                                          onClick={() => void handleCopy(seg.code, blockKey)}
                                        >
                                          {copiedBlockKey === blockKey ? (
                                            <Check className="mr-1 h-3 w-3 text-emerald-400" />
                                          ) : (
                                            <Copy className="mr-1 h-3 w-3" />
                                          )}
                                          Copy
                                        </Button>
                                        {cmdCheck.ok && (
                                          <Button
                                            type="button"
                                            variant="secondary"
                                            size="sm"
                                            className="h-6 px-2 text-[11px]"
                                            onClick={() => onInsertTerminalCommand(cmdCheck.command)}
                                            title="Pre-fill command in terminal without executing"
                                          >
                                            Insert in Terminal
                                          </Button>
                                        )}
                                      </div>
                                    </div>
                                    <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-snug">
                                      <code>{seg.code}</code>
                                    </pre>
                                  </div>
                                );
                              }

                              return (
                                <div
                                  key={blockKey}
                                  className="overflow-hidden rounded-md border bg-zinc-950 text-zinc-100"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-1 border-b border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-[11px]">
                                    <span className="font-mono text-zinc-300">{seg.language}</span>
                                    <div className="flex flex-wrap items-center gap-1">
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="sm"
                                        className="h-6 px-1.5 text-[11px] text-zinc-300 hover:bg-zinc-800 hover:text-white"
                                        onClick={() => void handleCopy(seg.code, blockKey)}
                                      >
                                        {copiedBlockKey === blockKey ? (
                                          <Check className="mr-1 h-3 w-3 text-emerald-400" />
                                        ) : (
                                          <Copy className="mr-1 h-3 w-3" />
                                        )}
                                        Copy
                                      </Button>
                                      <Button
                                        type="button"
                                        variant="secondary"
                                        size="sm"
                                        className="h-6 px-2 text-[11px]"
                                        disabled={!hasActiveFile || !matchesTarget || isStreaming}
                                        onClick={() => handleApplyBlock(msg, seg.code, "insert")}
                                        title={
                                          !hasActiveFile
                                            ? "Open a file in the editor to insert code"
                                            : matchesTarget
                                              ? "Insert at current cursor position"
                                              : "Active file changed since this suggestion was generated"
                                        }
                                      >
                                        <CornerDownLeft className="mr-1 h-3 w-3" />
                                        Insert at Cursor
                                      </Button>
                                      {hasActiveFile && matchesTarget && (
                                        <Button
                                          type="button"
                                          variant="outline"
                                          size="sm"
                                          className="h-6 border-zinc-700 bg-zinc-900 px-2 text-[11px] text-zinc-100 hover:bg-zinc-800"
                                          disabled={isStreaming}
                                          onClick={() => handleApplyBlock(msg, seg.code, "replace")}
                                          title="Replace currently selected text in editor"
                                        >
                                          <Replace className="mr-1 h-3 w-3" />
                                          Replace Selection
                                        </Button>
                                      )}
                                    </div>
                                  </div>
                                  <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-snug">
                                    <code>{seg.code}</code>
                                  </pre>
                                </div>
                              );
                            })}

                            {msg.status === "streaming" && segments.length > 0 && (
                              <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                                <Loader2 className="h-3 w-3 animate-spin" />
                                <span>Streaming response...</span>
                              </div>
                            )}

                            {msg.status === "stopped" && (
                              <div className="text-[11px] italic text-muted-foreground">
                                Generation stopped.
                              </div>
                            )}

                            {msg.status === "error" && (
                              <div className="flex items-center justify-between gap-2 rounded border border-destructive/40 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive">
                                <span className="min-w-0 flex-1">
                                  {msg.errorMessage || "Response failed."}
                                </span>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-6 shrink-0 px-2 text-[11px] text-destructive hover:bg-destructive/20"
                                  onClick={() => void handleRetry()}
                                  disabled={isStreaming}
                                >
                                  <RotateCcw className="mr-1 h-3 w-3" />
                                  Retry
                                </Button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </MessageContent>
                  </Message>
                );
              })}
              <div ref={scrollAnchorRef} />
            </MessageGroup>
          )}
        </ScrollArea>

        {/* Error / Rate-limit banner */}
        {error && (
          <CooldownBanner
            cooldownUntil={cooldownUntil}
            error={error}
            onDismiss={onDismissError}
          />
        )}

        {/* Composer */}
        <div className="border-t bg-background p-3">
          <div className="flex flex-col gap-2">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask about your code... (Enter to send, Shift+Enter for newline)"
              className="max-h-36 min-h-16 resize-none text-xs"
              disabled={isStreaming}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">
                Uses active file context only • Terminal commands require Enter
              </span>
              {isStreaming ? (
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="h-7 px-3 text-xs"
                  onClick={onStopGeneration}
                >
                  <Square className="mr-1 h-3 w-3" />
                  Stop
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  className="h-7 px-3 text-xs"
                  onClick={() => void handleSubmit()}
                  disabled={!input.trim()}
                >
                  <Send className="mr-1 h-3 w-3" />
                  Send
                </Button>
              )}
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
};
