import { useState, useRef, useCallback, useEffect } from "react";
import type { editor as MonacoEditorNS } from "monaco-editor";
import type { Monaco } from "@monaco-editor/react";
import {
  createAISuggestionController,
  type AIErrorKind,
  type AISuggestionStatePatch,
} from "@/modules/playground/lib/ai-suggestion-controller";

const isDev = process.env.NODE_ENV !== "production";

type EditorInstance = MonacoEditorNS.IStandaloneCodeEditor;

export interface FetchSuggestionContext {
  playgroundId?: string;
  filePath?: string;
}

interface AISuggestionsState {
  suggestion: string | null;
  isLoading: boolean;
  position: { line: number; column: number } | null;
  decoration: string[];
  isEnabled: boolean;
  error: string | null;
  errorKind: AIErrorKind | null;
  cooldownUntil: number | null;
}

interface UseAISuggestionsReturn extends AISuggestionsState {
  toggleEnabled: () => void;
  fetchSuggestion: (
    type: string,
    editor: EditorInstance | null,
    fileName?: string,
    context?: FetchSuggestionContext
  ) => Promise<void>;
  acceptSuggestion: (editor?: EditorInstance | null, monaco?: Monaco | null) => void;
  rejectSuggestion: (editor?: EditorInstance | null) => void;
  clearSuggestion: (editor?: EditorInstance | null) => void;
  dismissError: () => void;
  resetForProject: (playgroundId: string) => void;
}

function devLog(message: string, meta?: Record<string, unknown>) {
  if (isDev) {
    console.log(`[useAISuggestions] ${message}`, meta ?? "");
  }
}

export const useAISuggestions = (): UseAISuggestionsReturn => {
  const [state, setState] = useState<AISuggestionsState>({
    suggestion: null,
    isLoading: false,
    position: null,
    decoration: [],
    isEnabled: true,
    error: null,
    errorKind: null,
    cooldownUntil: null,
  });

  const isEnabledRef = useRef(state.isEnabled);
  const [controller] = useState(() => createAISuggestionController());

  useEffect(() => {
    isEnabledRef.current = state.isEnabled;
  }, [state.isEnabled]);

  useEffect(() => {
    return () => {
      controller.cancelInFlight(true);
    };
  }, [controller]);

  const applyPatch = useCallback((patch: AISuggestionStatePatch) => {
    setState((prev) => ({
      ...prev,
      ...patch,
    }));
  }, []);

  const toggleEnabled = useCallback(() => {
    const nextEnabled = !isEnabledRef.current;
    isEnabledRef.current = nextEnabled;
    devLog("Toggling AI suggestions", { enabled: nextEnabled });

    if (!nextEnabled) {
      controller.cancelInFlight(true);
      setState((prev) => ({
        ...prev,
        isEnabled: false,
        isLoading: false,
        suggestion: null,
        position: null,
        decoration: [],
        error: null,
        errorKind: null,
      }));
      return;
    }

    setState((prev) => ({ ...prev, isEnabled: true, error: null, errorKind: null }));
  }, [controller]);

  const fetchSuggestion = useCallback(
    async (
      type: string,
      editor: EditorInstance | null,
      fileName?: string,
      context?: FetchSuggestionContext
    ) => {
      if (!isEnabledRef.current || !editor) {
        return;
      }

      const model = editor.getModel();
      const cursorPosition = editor.getPosition();

      if (!model || !cursorPosition) {
        return;
      }

      const outcome = await controller.requestCompletion({
        playgroundId: context?.playgroundId || "",
        filePath: context?.filePath || fileName || "",
        fileName,
        language: model.getLanguageId(),
        fileContent: model.getValue(),
        cursorLine1Based: cursorPosition.lineNumber,
        cursorColumn1Based: cursorPosition.column,
        suggestionType: type,
        isEnabled: isEnabledRef.current,
        onStatePatch: applyPatch,
      });

      if (outcome.status === "cache-hit" || outcome.status === "completed") {
        devLog("Suggestion ready", { status: outcome.status });
      }
    },
    [applyPatch, controller]
  );

  // State cleanup only: Monaco's inline completion controller performs the edit.
  const acceptSuggestion = useCallback(() => {
    devLog("Suggestion accepted");
    controller.cancelInFlight(true);
    setState((prev) => ({
      ...prev,
      suggestion: null,
      position: null,
      decoration: [],
      isLoading: false,
      error: null,
      errorKind: null,
      cooldownUntil: null,
    }));
  }, [controller]);

  const rejectSuggestion = useCallback(() => {
    devLog("Suggestion rejected");
    controller.cancelInFlight(true);
    setState((prev) => ({
      ...prev,
      suggestion: null,
      position: null,
      decoration: [],
      isLoading: false,
    }));
  }, [controller]);

  const clearSuggestion = useCallback(() => {
    controller.cancelInFlight(true);
    setState((prev) => ({
      ...prev,
      suggestion: null,
      position: null,
      decoration: [],
      isLoading: false,
    }));
  }, [controller]);

  const dismissError = useCallback(() => {
    setState((prev) => ({
      ...prev,
      error: null,
      errorKind: null,
    }));
  }, []);

  const resetForProject = useCallback(
    (playgroundId: string) => {
      controller.resetForProject(playgroundId);
      setState((prev) => ({
        ...prev,
        suggestion: null,
        position: null,
        decoration: [],
        isLoading: false,
        error: null,
        errorKind: null,
        cooldownUntil: null,
      }));
    },
    [controller]
  );

  return {
    ...state,
    toggleEnabled,
    fetchSuggestion,
    acceptSuggestion,
    rejectSuggestion,
    clearSuggestion,
    dismissError,
    resetForProject,
  };
};
