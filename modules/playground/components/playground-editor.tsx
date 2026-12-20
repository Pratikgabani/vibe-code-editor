"use client"

import { useRef, useEffect, useCallback } from "react"
import Editor, { type Monaco } from "@monaco-editor/react"
import type { editor as MonacoEditorNS, IDisposable, languages, Position, CancellationToken } from "monaco-editor"
import { configureMonaco, defaultEditorOptions, getEditorLanguage } from "@/modules/playground/lib/editor-config"
import type { TemplateFile } from "@/modules/playground/lib/path-to-json"

const isDev = process.env.NODE_ENV !== "production"
const DEBOUNCE_DELAY_MS = 600

type EditorInstance = MonacoEditorNS.IStandaloneCodeEditor

function devLog(message: string, meta?: Record<string, unknown>) {
  if (isDev) {
    console.log(`[PlaygroundEditor] ${message}`, meta ?? "")
  }
}

interface PlaygroundEditorProps {
  activeFile: TemplateFile | undefined
  content: string
  onContentChange: (value: string) => void
  suggestion: string | null
  suggestionLoading: boolean
  suggestionPosition: { line: number; column: number } | null
  onAcceptSuggestion: (editor: EditorInstance, monaco: Monaco) => void
  onRejectSuggestion: (editor: EditorInstance) => void
  onTriggerSuggestion: (type: string, editor: EditorInstance, fileName?: string) => void
  isAIEnabled?: boolean
}

interface PendingSuggestion {
  text: string
  position: { line: number; column: number }
  id: string
}

export const PlaygroundEditor = ({
  activeFile,
  content,
  onContentChange,
  suggestion,
  suggestionLoading,
  suggestionPosition,
  onAcceptSuggestion,
  onRejectSuggestion,
  onTriggerSuggestion,
  isAIEnabled = true,
}: PlaygroundEditorProps) => {
  const editorRef = useRef<EditorInstance | null>(null)
  const monacoRef = useRef<Monaco | null>(null)
  const disposablesRef = useRef<IDisposable[]>([])
  const pendingSuggestionRef = useRef<PendingSuggestion | null>(null)
  const activeItemRef = useRef<{ item: languages.InlineCompletion; id: string } | null>(null)
  const handledIdsRef = useRef<Set<string>>(new Set())
  const isAcceptingSuggestionRef = useRef(false)
  const suggestionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Keep fresh refs for callbacks & reactive props used inside Monaco mount listeners
  const activeFileRef = useRef(activeFile)
  const suggestionLoadingRef = useRef(suggestionLoading)
  const isAIEnabledRef = useRef(isAIEnabled)
  const onAcceptSuggestionRef = useRef(onAcceptSuggestion)
  const onRejectSuggestionRef = useRef(onRejectSuggestion)
  const onTriggerSuggestionRef = useRef(onTriggerSuggestion)

  useEffect(() => {
    activeFileRef.current = activeFile
  }, [activeFile])

  useEffect(() => {
    suggestionLoadingRef.current = suggestionLoading
  }, [suggestionLoading])

  useEffect(() => {
    isAIEnabledRef.current = isAIEnabled
  }, [isAIEnabled])

  useEffect(() => {
    onAcceptSuggestionRef.current = onAcceptSuggestion
  }, [onAcceptSuggestion])

  useEffect(() => {
    onRejectSuggestionRef.current = onRejectSuggestion
  }, [onRejectSuggestion])

  useEffect(() => {
    onTriggerSuggestionRef.current = onTriggerSuggestion
  }, [onTriggerSuggestion])

  const getActiveFileName = useCallback(() => {
    const file = activeFileRef.current
    if (!file) return undefined
    return file.fileExtension ? `${file.filename}.${file.fileExtension}` : file.filename
  }, [])

  const clearPendingTimer = useCallback(() => {
    if (suggestionTimeoutRef.current) {
      clearTimeout(suggestionTimeoutRef.current)
      suggestionTimeoutRef.current = null
    }
  }, [])

  const hideInlineSuggestion = useCallback(() => {
    pendingSuggestionRef.current = null
    activeItemRef.current = null
    if (editorRef.current) {
      editorRef.current.trigger("ai", "editor.action.inlineSuggest.hide", null)
    }
  }, [])

  // Sync incoming suggestion prop into the persistent Monaco InlineCompletionsProvider
  useEffect(() => {
    const editor = editorRef.current
    const monaco = monacoRef.current
    if (!editor || !monaco) return

    if (isAcceptingSuggestionRef.current) return

    if (suggestion && suggestionPosition) {
      const cleanSuggestion = suggestion.replace(/\r/g, "")
      const suggestionId = `suggestion-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

      pendingSuggestionRef.current = {
        text: cleanSuggestion,
        position: suggestionPosition,
        id: suggestionId,
      }

      devLog("Suggestion ready for Monaco", {
        suggestionId,
        line: suggestionPosition.line,
        column: suggestionPosition.column,
        preview: cleanSuggestion.slice(0, 60),
      })

      const triggerTimer = setTimeout(() => {
        if (editorRef.current && pendingSuggestionRef.current?.id === suggestionId) {
          editorRef.current.trigger("ai", "editor.action.inlineSuggest.trigger", null)
        }
      }, 16)

      return () => clearTimeout(triggerTimer)
    } else {
      pendingSuggestionRef.current = null
      activeItemRef.current = null
      editor.trigger("ai", "editor.action.inlineSuggest.hide", null)
    }
  }, [suggestion, suggestionPosition])

  // Clear pending timers and stale suggestions when switching files
  useEffect(() => {
    clearPendingTimer()
    if (pendingSuggestionRef.current || suggestionLoadingRef.current) {
      hideInlineSuggestion()
      if (editorRef.current) {
        onRejectSuggestionRef.current(editorRef.current)
      }
    }
  }, [activeFile?.filename, activeFile?.fileExtension, clearPendingTimer, hideInlineSuggestion])

  // If AI gets toggled off, clear timers and hide any active suggestion
  useEffect(() => {
    if (!isAIEnabled) {
      clearPendingTimer()
      hideInlineSuggestion()
    }
  }, [isAIEnabled, clearPendingTimer, hideInlineSuggestion])

  const updateEditorLanguage = useCallback((file: TemplateFile | undefined) => {
    if (!file || !monacoRef.current || !editorRef.current) return
    const model = editorRef.current.getModel()
    if (!model) return

    const language = getEditorLanguage(file.fileExtension || "")
    try {
      monacoRef.current.editor.setModelLanguage(model, language)
    } catch (error) {
      console.warn("Failed to set editor language:", error)
    }
  }, [])

  const handleEditorDidMount = (editor: EditorInstance, monaco: Monaco) => {
    editorRef.current = editor
    monacoRef.current = monaco
    devLog("Editor instance mounted")

    // Dispose any prior registrations if onMount runs more than once
    for (const d of disposablesRef.current) {
      d.dispose()
    }
    disposablesRef.current = []

    editor.updateOptions({
      ...(defaultEditorOptions as unknown as MonacoEditorNS.IStandaloneEditorConstructionOptions),
      inlineSuggest: {
        enabled: true,
        mode: "prefix",
        suppressSuggestions: false,
      },
      suggest: {
        preview: false,
        showInlineDetails: false,
        insertMode: "replace",
      },
      quickSuggestions: {
        other: true,
        comments: false,
        strings: false,
      },
      cursorSmoothCaretAnimation: "on",
    })

    configureMonaco(monaco)

    const markSuggestionAccepted = (suggestionId: string) => {
      if (handledIdsRef.current.has(suggestionId)) return
      handledIdsRef.current.add(suggestionId)
      if (handledIdsRef.current.size > 50) {
        const first = handledIdsRef.current.values().next().value
        if (first) handledIdsRef.current.delete(first)
      }

      devLog("Suggestion accepted", { id: suggestionId })
      isAcceptingSuggestionRef.current = true
      clearPendingTimer()
      pendingSuggestionRef.current = null
      activeItemRef.current = null
      onAcceptSuggestionRef.current(editor, monaco)

      setTimeout(() => {
        isAcceptingSuggestionRef.current = false
      }, 150)
    }

    // Command executed reliably upon acceptance across all Monaco versions (0.55.x - 0.57.x)
    const acceptCommandId = `vibe.inlineSuggest.accept.${editor.getId()}`
    const acceptCommandDisposable = monaco.editor.registerCommand(
      acceptCommandId,
      (_accessor: unknown, suggestionId?: string) => {
        if (suggestionId) {
          markSuggestionAccepted(suggestionId)
        }
      },
    )
    disposablesRef.current.push(acceptCommandDisposable)

    // Register a single wildcard InlineCompletionsProvider compliant with Monaco 0.55+ & 0.57+
    const provider = {
      provideInlineCompletions: async (
        model: MonacoEditorNS.ITextModel,
        position: Position,
        _context: languages.InlineCompletionContext,
        token: CancellationToken,
      ) => {
        const pending = pendingSuggestionRef.current

        if (
          !pending ||
          handledIdsRef.current.has(pending.id) ||
          isAcceptingSuggestionRef.current ||
          token.isCancellationRequested
        ) {
          return { items: [] }
        }

        if (position.lineNumber !== pending.position.line) {
          return { items: [] }
        }

        let insertText = pending.text

        if (position.column < pending.position.column) {
          return { items: [] }
        }

        // If user typed additional matching characters while the request was in-flight,
        // slice the already-typed prefix so ghost text stays aligned without duplication.
        if (position.column > pending.position.column) {
          if (position.column > pending.position.column + 12) {
            return { items: [] }
          }
          const typedBetween = model.getValueInRange(
            new monaco.Range(
              position.lineNumber,
              pending.position.column,
              position.lineNumber,
              position.column,
            ),
          )
          if (!insertText.startsWith(typedBetween) || insertText.length <= typedBetween.length) {
            return { items: [] }
          }
          insertText = insertText.slice(typedBetween.length)
        }

        if (!insertText) {
          return { items: [] }
        }

        const item: languages.InlineCompletion = {
          insertText,
          range: new monaco.Range(
            position.lineNumber,
            position.column,
            position.lineNumber,
            position.column,
          ),
          command: {
            id: acceptCommandId,
            title: "Accept AI Suggestion",
            arguments: [pending.id],
          },
        }

        activeItemRef.current = { item, id: pending.id }

        return { items: [item] }
      },
      handleItemDidShow: (_completions: languages.InlineCompletions, item: languages.InlineCompletion) => {
        const activeItem = activeItemRef.current
        if (activeItem && activeItem.item === item) {
          devLog("Suggestion delivered to Monaco", { id: activeItem.id })
        }
      },
      handleEndOfLifetime: (
        _completions: languages.InlineCompletions,
        item: languages.InlineCompletion,
        reason: languages.InlineCompletionEndOfLifeReason,
      ) => {
        const activeItem = activeItemRef.current
        if (!activeItem || activeItem.item !== item || !reason) {
          return
        }

        const acceptedKind = monaco.languages.InlineCompletionEndOfLifeReasonKind?.Accepted
        const rejectedKind = monaco.languages.InlineCompletionEndOfLifeReasonKind?.Rejected
        const ignoredKind = monaco.languages.InlineCompletionEndOfLifeReasonKind?.Ignored

        if (reason.kind === acceptedKind) {
          markSuggestionAccepted(activeItem.id)
        } else if (
          reason.kind === rejectedKind ||
          (reason.kind === ignoredKind &&
            "userTypingDisagreed" in reason &&
            !reason.supersededBy &&
            reason.userTypingDisagreed)
        ) {
          devLog("Suggestion dismissed or rejected", {
            id: activeItem.id,
            kind: reason.kind,
          })
          pendingSuggestionRef.current = null
          activeItemRef.current = null
          onRejectSuggestionRef.current(editor)
        }
      },
      disposeInlineCompletions: (
        _completions: languages.InlineCompletions,
        reason: languages.InlineCompletionsDisposeReason,
      ) => {
        devLog("Inline completions disposed", { reason: reason?.kind })
      },
      // Compatibility hook for Monaco 0.55.x loaded via CDN
      freeInlineCompletions: () => {
        devLog("Inline completions freed")
      },
    }

    const providerDisposable = monaco.languages.registerInlineCompletionsProvider(
      "*",
      provider as languages.InlineCompletionsProvider,
    )
    disposablesRef.current.push(providerDisposable)

    // Manual trigger: Ctrl/Cmd + Space
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Space, () => {
      if (!isAIEnabledRef.current) return
      clearPendingTimer()
      devLog("AI suggestion trigger activated (Ctrl+Space)")
      onTriggerSuggestionRef.current("completion", editor, getActiveFileName())
    })

    // Fallback Tab accept only when Monaco's built-in Tab skips indented line-start suggestions
    editor.addCommand(
      monaco.KeyCode.Tab,
      () => {
        editor.trigger("ai", "editor.action.inlineSuggest.commit", null)
      },
      "editorTextFocus && !editorReadonly && !suggestWidgetVisible && inlineSuggestionVisible && !inlineSuggestionHasIndentationLessThanTabSize",
    )

    // Dismiss active suggestion or cancel in-flight fetch on Escape
    editor.addCommand(
      monaco.KeyCode.Escape,
      () => {
        clearPendingTimer()
        if (pendingSuggestionRef.current || suggestionLoadingRef.current) {
          devLog("Suggestion dismissed via Escape")
          hideInlineSuggestion()
          onRejectSuggestionRef.current(editor)
        }
      },
      "editorTextFocus && !suggestWidgetVisible",
    )

    // Track cursor movement to clear out-of-range suggestions and cancel stale timers
    const cursorListener = editor.onDidChangeCursorPosition((e: MonacoEditorNS.ICursorPositionChangedEvent) => {
      if (isAcceptingSuggestionRef.current) return

      const newPosition = e.position

      if (pendingSuggestionRef.current) {
        const suggestionPos = pendingSuggestionRef.current.position
        if (
          newPosition.lineNumber !== suggestionPos.line ||
          newPosition.column < suggestionPos.column ||
          newPosition.column > suggestionPos.column + 12
        ) {
          devLog("Cursor moved away from suggestion, clearing")
          hideInlineSuggestion()
          onRejectSuggestionRef.current(editor)
        }
      }

      // If the user explicitly clicked or navigated away, cancel any pending typing debounce
      if (e.reason === monaco.editor.CursorChangeReason.Explicit) {
        clearPendingTimer()
      }
    })
    disposablesRef.current.push(cursorListener)

    // Debounced auto-trigger on real user edits
    const contentListener = editor.onDidChangeModelContent((e: MonacoEditorNS.IModelContentChangedEvent) => {
      if (isAcceptingSuggestionRef.current || e.isFlush || !editor.hasTextFocus()) {
        return
      }

      if (!isAIEnabledRef.current) {
        return
      }

      clearPendingTimer()

      const model = editor.getModel()
      const position = editor.getPosition()
      if (!model || !position) return

      // If this edit inserted the active suggestion (e.g. via native Tab / toolbar Accept),
      // skip clearing/re-triggering so Monaco's acceptance command finishes cleanly.
      if (pendingSuggestionRef.current && e.changes.length === 1) {
        const inserted = e.changes[0].text.replace(/\r/g, "")
        if (
          inserted === pendingSuggestionRef.current.text ||
          (inserted.length >= 2 && pendingSuggestionRef.current.text.endsWith(inserted))
        ) {
          return
        }
      }

      // If there is a pending suggestion and user's edit diverged from it, clear it cleanly
      if (pendingSuggestionRef.current && e.changes.length > 0) {
        const pending = pendingSuggestionRef.current
        const change = e.changes[0]
        const isOnSameLine = position.lineNumber === pending.position.line
        const typedPrefix =
          isOnSameLine && position.column >= pending.position.column
            ? model.getValueInRange(
                new monaco.Range(
                  position.lineNumber,
                  pending.position.column,
                  position.lineNumber,
                  position.column,
                ),
              )
            : null

        const matchesPendingPrefix =
          typedPrefix !== null &&
          typedPrefix.length > 0 &&
          pending.text.startsWith(typedPrefix) &&
          pending.text.length > typedPrefix.length

        if (!matchesPendingPrefix && change.text !== pending.text) {
          hideInlineSuggestion()
          onRejectSuggestionRef.current(editor)
        }
      }

      // Trigger completion after typing pause when the file has non-empty code
      const currentValue = model.getValue()
      if (currentValue.trim().length === 0) {
        return
      }

      suggestionTimeoutRef.current = setTimeout(() => {
        if (!editorRef.current || !isAIEnabledRef.current || isAcceptingSuggestionRef.current) {
          return
        }
        devLog("AI suggestion trigger activated (debounced typing)")
        onTriggerSuggestionRef.current("completion", editorRef.current, getActiveFileName())
      }, DEBOUNCE_DELAY_MS)
    })
    disposablesRef.current.push(contentListener)

    updateEditorLanguage(activeFileRef.current)
  }

  useEffect(() => {
    updateEditorLanguage(activeFile)
  }, [activeFile, updateEditorLanguage])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      clearPendingTimer()
      for (const d of disposablesRef.current) {
        d.dispose()
      }
      disposablesRef.current = []
    }
  }, [clearPendingTimer])

  const hasActiveSuggestion = Boolean(suggestion && suggestionPosition && !suggestionLoading)

  return (
    <div className="h-full relative">
      {/* Loading indicator */}
      {suggestionLoading && (
        <div className="absolute top-2 right-2 z-10 bg-red-100 dark:bg-red-900 px-2 py-1 rounded text-xs text-red-700 dark:text-red-300 flex items-center gap-1">
          <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse"></div>
          AI thinking...
        </div>
      )}

      {/* Active suggestion indicator */}
      {hasActiveSuggestion && (
        <div className="absolute top-2 right-2 z-10 bg-green-100 dark:bg-green-900 px-2 py-1 rounded text-xs text-green-700 dark:text-green-300 flex items-center gap-1">
          <div className="w-2 h-2 bg-green-500 rounded-full"></div>
          Press Tab to accept
        </div>
      )}

      <Editor
        height="100%"
        value={content}
        onChange={(value) => onContentChange(value || "")}
        onMount={handleEditorDidMount}
        language={activeFile ? getEditorLanguage(activeFile.fileExtension || "") : "plaintext"}
        options={defaultEditorOptions as unknown as MonacoEditorNS.IStandaloneEditorConstructionOptions}
      />
    </div>
  )
}
