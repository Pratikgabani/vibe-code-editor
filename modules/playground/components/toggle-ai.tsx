"use client";

import React, { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import {
  Bot,
  FileText,
  Loader2,
  Power,
  PowerOff,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { AIChatSidePanel } from "@/modules/playground/components/ai-chat-sidepanel";
import type { ChatMessage, MessageEditorTarget } from "@/modules/playground/lib/ai-chat-controller";
import type {
  ActiveFileChatContext,
  ApplyCodeInput,
  ApplyCodeOutcome,
} from "@/modules/playground/lib/ai-chat-utils";
import type { EditorActiveSnapshot } from "@/modules/playground/components/playground-editor";

interface ToggleAIProps {
  playgroundId: string;
  isEnabled: boolean;
  onToggle: (value: boolean) => void;
  suggestionLoading: boolean;
  loadingProgress?: number;
  activeFeature?: string;
  messages: ChatMessage[];
  isChatStreaming: boolean;
  chatError: string | null;
  chatCooldownUntil: number | null;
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
  onDismissChatError: () => void;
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

const ToggleAI: React.FC<ToggleAIProps> = ({
  playgroundId,
  isEnabled,
  onToggle,
  suggestionLoading,
  loadingProgress = 0,
  activeFeature,
  messages,
  isChatStreaming,
  chatError,
  chatCooldownUntil,
  onSendMessage,
  onStopGeneration,
  onRetryLastMessage,
  onClearConversation,
  onDismissChatError,
  getEditorSnapshot,
  onApplyCode,
  onInsertTerminalCommand,
  activeFileFallback,
}) => {
  const [isChatOpen, setIsChatOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              size="sm"
              variant={isEnabled ? "default" : "outline"}
              className={cn(
                "relative h-8 gap-2 px-3 text-sm font-medium transition-all duration-200",
                isEnabled
                  ? "border-zinc-800 bg-zinc-900 text-zinc-50 hover:bg-zinc-800 dark:border-zinc-200 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-zinc-200"
                  : "border-border bg-background text-foreground hover:bg-accent",
                (suggestionLoading || isChatStreaming) && "opacity-75"
              )}
            />
          }
        >
          {suggestionLoading || isChatStreaming ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Bot className="h-4 w-4" />
          )}
          <span>AI</span>
          {isEnabled ? (
            <div className="h-2 w-2 animate-pulse rounded-full bg-green-500" />
          ) : (
            <div className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-72">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="flex items-center justify-between py-2">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-muted-foreground" />
                <span className="text-sm font-medium">AI Assistant</span>
              </div>
              <Badge
                variant="outline"
                className={cn(
                  "text-xs",
                  isEnabled
                    ? "border-zinc-800 bg-zinc-900 text-zinc-50 dark:border-zinc-200 dark:bg-zinc-50 dark:text-zinc-900"
                    : "bg-muted text-muted-foreground"
                )}
              >
                {isEnabled ? "Active" : "Inactive"}
              </Badge>
            </DropdownMenuLabel>
          </DropdownMenuGroup>

          {suggestionLoading && activeFeature && (
            <div className="px-3 pb-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{activeFeature}</span>
                  <span>{Math.round(loadingProgress)}%</span>
                </div>
                <Progress value={loadingProgress} className="h-1.5" />
              </div>
            </div>
          )}

          <DropdownMenuSeparator />

          <DropdownMenuItem
            onClick={() => onToggle(!isEnabled)}
            className="cursor-pointer py-2.5"
          >
            <div className="flex w-full items-center justify-between">
              <div className="flex items-center gap-3">
                {isEnabled ? (
                  <Power className="h-4 w-4 text-muted-foreground" />
                ) : (
                  <PowerOff className="h-4 w-4 text-muted-foreground" />
                )}
                <div>
                  <div className="text-sm font-medium">
                    {isEnabled ? "Disable" : "Enable"} AI
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Toggle AI inline autocomplete
                  </div>
                </div>
              </div>
              <div
                className={cn(
                  "relative h-4 w-8 rounded-full border transition-all duration-200",
                  isEnabled
                    ? "border-zinc-900 bg-zinc-900 dark:border-zinc-50 dark:bg-zinc-50"
                    : "border-border bg-muted"
                )}
              >
                <div
                  className={cn(
                    "absolute top-0.5 h-3 w-3 rounded-full bg-background transition-all duration-200",
                    isEnabled ? "left-4" : "left-0.5"
                  )}
                />
              </div>
            </div>
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          <DropdownMenuItem
            onClick={() => setIsChatOpen(true)}
            className="cursor-pointer py-2.5"
          >
            <div className="flex w-full items-center gap-3">
              <FileText className="h-4 w-4 text-muted-foreground" />
              <div>
                <div className="text-sm font-medium">Open Chat</div>
                <div className="text-xs text-muted-foreground">
                  Chat with AI assistant
                </div>
              </div>
            </div>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AIChatSidePanel
        playgroundId={playgroundId}
        isOpen={isChatOpen}
        onClose={() => setIsChatOpen(false)}
        messages={messages}
        isStreaming={isChatStreaming}
        error={chatError}
        cooldownUntil={chatCooldownUntil}
        onSendMessage={onSendMessage}
        onStopGeneration={onStopGeneration}
        onRetryLastMessage={onRetryLastMessage}
        onClearConversation={onClearConversation}
        onDismissError={onDismissChatError}
        getEditorSnapshot={getEditorSnapshot}
        onApplyCode={onApplyCode}
        onInsertTerminalCommand={onInsertTerminalCommand}
        activeFileFallback={activeFileFallback}
      />
    </>
  );
};

export default ToggleAI;
