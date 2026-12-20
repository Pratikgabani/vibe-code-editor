import { useState, useRef, useCallback, useEffect } from "react";
import type { editor as MonacoEditorNS } from "monaco-editor";
import type { Monaco } from "@monaco-editor/react";

const isDev = process.env.NODE_ENV !== "production";

type EditorInstance = MonacoEditorNS.IStandaloneCodeEditor;

interface AISuggestionsState {
  suggestion: string | null;
  isLoading: boolean;
  position: { line: number; column: number } | null;
  decoration: string[];
  isEnabled: boolean;
  error: string | null;
}

interface UseAISuggestionsReturn extends AISuggestionsState {
  toggleEnabled: () => void;
  fetchSuggestion: (type: string, editor: EditorInstance | null, fileName?: string) => Promise<void>;
  acceptSuggestion: (editor?: EditorInstance | null, monaco?: Monaco | null) => void;
  rejectSuggestion: (editor?: EditorInstance | null) => void;
  clearSuggestion: (editor?: EditorInstance | null) => void;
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
  });

  const isEnabledRef = useRef(state.isEnabled);
  const abortControllerRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    isEnabledRef.current = state.isEnabled;
  }, [state.isEnabled]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const toggleEnabled = useCallback(() => {
    const nextEnabled = !isEnabledRef.current;
    isEnabledRef.current = nextEnabled;
    devLog("Toggling AI suggestions", { enabled: nextEnabled });

    if (!nextEnabled) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      requestSeqRef.current += 1;
      setState((prev) => ({
        ...prev,
        isEnabled: false,
        isLoading: false,
        suggestion: null,
        position: null,
        decoration: [],
        error: null,
      }));
      return;
    }

    setState((prev) => ({ ...prev, isEnabled: true, error: null }));
  }, []);

  const fetchSuggestion = useCallback(
    async (type: string, editor: EditorInstance | null, fileName?: string) => {
      if (!isEnabledRef.current) {
        devLog("Skipping fetch - AI suggestions disabled");
        return;
      }

      if (!editor) {
        devLog("Skipping fetch - editor instance unavailable");
        return;
      }

      const model = editor.getModel();
      const cursorPosition = editor.getPosition();

      if (!model || !cursorPosition) {
        devLog("Skipping fetch - editor model or cursor position unavailable");
        return;
      }

      const fileContent = model.getValue();
      const language = model.getLanguageId();

      // Abort any previous in-flight request before issuing a new one
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      const controller = new AbortController();
      abortControllerRef.current = controller;
      const reqId = ++requestSeqRef.current;

      devLog("Editor content captured & request initiated", {
        reqId,
        fileName: fileName || "unknown",
        language: language || "unknown",
        line: cursorPosition.lineNumber,
        column: cursorPosition.column,
        contentLength: fileContent.length,
      });

      setState((prev) => ({
        ...prev,
        isLoading: true,
        error: null,
      }));

      const timeoutId = setTimeout(() => {
        controller.abort();
      }, 16000);

      try {
        const payload = {
          fileContent,
          cursorLine: cursorPosition.lineNumber - 1,
          cursorColumn: cursorPosition.column - 1,
          suggestionType: type,
          fileName,
          language,
        };

        const response = await fetch("/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });

        // Ignore stale or aborted responses
        if (reqId !== requestSeqRef.current || controller.signal.aborted) {
          return;
        }

        if (!response.ok) {
          let errMessage = `API responded with status ${response.status}`;
          let errStage = "api-response";
          try {
            const errBody = await response.json();
            if (errBody?.error) errMessage = errBody.error;
            if (errBody?.stage) errStage = errBody.stage;
          } catch {
            // Response body wasn't JSON (e.g. HTML redirect on auth failure)
          }

          console.error("[useAISuggestions] failure", {
            stage: errStage,
            status: response.status,
            message: errMessage,
          });

          setState((prev) => ({
            ...prev,
            isLoading: false,
            suggestion: null,
            position: null,
            error: errMessage,
          }));
          return;
        }

        const data = await response.json();

        if (reqId !== requestSeqRef.current || controller.signal.aborted) {
          return;
        }

        const rawSuggestion =
          typeof data?.suggestion === "string" ? data.suggestion.replace(/\r/g, "") : "";

        if (
          rawSuggestion.trim().length > 0 &&
          !rawSuggestion.startsWith("// AI suggestion unavailable")
        ) {
          devLog("Suggestion received from API", {
            reqId,
            length: rawSuggestion.length,
            line: cursorPosition.lineNumber,
            column: cursorPosition.column,
          });

          setState((prev) => ({
            ...prev,
            suggestion: rawSuggestion,
            position: {
              line: cursorPosition.lineNumber,
              column: cursorPosition.column,
            },
            isLoading: false,
            error: null,
          }));
        } else {
          devLog("Empty suggestion received from API", {
            reqId,
            finishReason: data?.metadata?.finishReason ?? null,
          });
          setState((prev) => ({
            ...prev,
            suggestion: null,
            position: null,
            isLoading: false,
            error: null,
          }));
        }
      } catch (error: unknown) {
        if (error instanceof Error && error.name === "AbortError") {
          devLog("Request aborted (superseded or cancelled)", { reqId });
          if (reqId === requestSeqRef.current) {
            setState((prev) => (prev.isLoading ? { ...prev, isLoading: false } : prev));
          }
          return;
        }

        const message = error instanceof Error ? error.message : "Failed to fetch AI suggestion";
        console.error("[useAISuggestions] failure", {
          stage: "network-fetch",
          status: 0,
          message,
        });

        if (reqId === requestSeqRef.current) {
          setState((prev) => ({
            ...prev,
            isLoading: false,
            error: message,
          }));
        }
      } finally {
        clearTimeout(timeoutId);
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
      }
    },
    [],
  );

  // State cleanup only: Monaco's inline completion controller
  // performs the single text edit so we never insert the suggestion twice.
  const acceptSuggestion = useCallback(() => {
    devLog("Suggestion accepted");
    requestSeqRef.current += 1;
    setState((prev) => ({
      ...prev,
      suggestion: null,
      position: null,
      decoration: [],
      isLoading: false,
      error: null,
    }));
  }, []);

  const rejectSuggestion = useCallback(() => {
    devLog("Suggestion rejected");
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    requestSeqRef.current += 1;
    setState((prev) => ({
      ...prev,
      suggestion: null,
      position: null,
      decoration: [],
      isLoading: false,
    }));
  }, []);

  const clearSuggestion = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    requestSeqRef.current += 1;
    setState((prev) => ({
      ...prev,
      suggestion: null,
      position: null,
      decoration: [],
      isLoading: false,
    }));
  }, []);

  return {
    ...state,
    toggleEnabled,
    fetchSuggestion,
    acceptSuggestion,
    rejectSuggestion,
    clearSuggestion,
  };
};
