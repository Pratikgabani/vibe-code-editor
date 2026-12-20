"use client";

import { useCallback, useEffect, useState } from "react";
import {
  createAIChatController,
  type AIChatState,
  type MessageEditorTarget,
} from "@/modules/playground/lib/ai-chat-controller";
import type { ActiveFileChatContext } from "@/modules/playground/lib/ai-chat-utils";

export function useAIChat(playgroundId: string) {
  const [chatState, setChatState] = useState<AIChatState>(() => ({
    playgroundId,
    messages: [],
    isStreaming: false,
    error: null,
    errorCode: null,
    cooldownUntil: null,
  }));

  const [controller] = useState(() =>
    createAIChatController({
      onStateChange: (next) => {
        setChatState({ ...next });
      },
    })
  );

  useEffect(() => {
    controller.resetForPlayground(playgroundId);
  }, [controller, playgroundId]);

  useEffect(() => {
    return () => {
      controller.stopGeneration();
    };
  }, [controller]);

  const sendMessage = useCallback(
    (
      message: string,
      activeFile?: ActiveFileChatContext,
      editorTarget?: MessageEditorTarget
    ) =>
      controller.sendMessage({
        playgroundId,
        message,
        activeFile,
        editorTarget,
      }),
    [controller, playgroundId]
  );

  const retryLastMessage = useCallback(
    (latestActiveFile?: ActiveFileChatContext, latestEditorTarget?: MessageEditorTarget) =>
      controller.retryLastMessage(playgroundId, latestActiveFile, latestEditorTarget),
    [controller, playgroundId]
  );

  const stopGeneration = useCallback(() => {
    controller.stopGeneration();
  }, [controller]);

  const clearConversation = useCallback(() => {
    controller.clearConversation();
  }, [controller]);

  const dismissError = useCallback(() => {
    controller.dismissError();
  }, [controller]);

  return {
    messages: chatState.messages,
    isStreaming: chatState.isStreaming,
    error: chatState.error,
    errorCode: chatState.errorCode,
    cooldownUntil: chatState.cooldownUntil,
    sendMessage,
    retryLastMessage,
    stopGeneration,
    clearConversation,
    dismissError,
  };
}
