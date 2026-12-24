"use client"

import { useRef, useEffect, useCallback, useState, forwardRef, useImperativeHandle } from "react"
import Editor, { type Monaco } from "@monaco-editor/react"
import type { editor as MonacoEditorNS, IDisposable, languages, Position, CancellationToken } from "monaco-editor"
import { X } from "lucide-react"
import {
  buildPlaygroundModelPath,
  configureMonaco,
  defaultEditorOptions,
  getEditorLanguage,
  getPlaygroundModelPrefix,
} from "@/modules/playground/lib/editor-config"
import { formatFileName } from "@/modules/playground/lib/path-utils"
import { evaluateEditCompletionTrigger } from "@/modules/playground/lib/ai-rate-limit"
import {
  applyCodeToEditorInstance,
  type ApplyCodeInput,
  type ApplyCodeOutcome,
} from "@/modules/playground/lib/ai-chat-utils"
import type { AIErrorKind } from "@/modules/playground/lib/ai-suggestion-controller"
import type { FetchSuggestionContext } from "@/modules/playground/hooks/useAISuggestion"
import type { TemplateFile } from "@/modules/playground/lib/path-to-json"

const isDev = process.env.NODE_ENV !== "production"

type EditorInstance = MonacoEditorNS.IStandaloneCodeEditor

function devLog(message: string, meta?: Record<string, unknown>) {
  if (isDev) {
    console.log(`[PlaygroundEditor] ${message}`, meta ?? "")
  }
}

function AIErrorStatusBadge({
  error,
  errorKind,
  cooldownUntil,
  onDismiss,
}: {
  error: string
  errorKind?: AIErrorKind | null
  cooldownUntil?: number | null
  onDismiss?: () => void
}) {
  const [tickNow, setTickNow] = useState<number>(() => Date.now())

  useEffect(() => {
    if (!cooldownUntil) return
    const timer = setInterval(() => {
      setTickNow(Date.now())
    }, 1000)
    return () => clearInterval(timer)
  }, [cooldownUntil])

  const remainingSeconds =
    cooldownUntil && cooldownUntil > tickNow
      ? Math.max(1, Math.ceil((cooldownUntil - tickNow) / 1000))
      : 0

  const label =
    errorKind === "rate-limit" && remainingSeconds > 0
      ? `AI rate-limited (${remainingSeconds}s)`
      : error

  return (
    <div
      role="status"
      className="absolute top-2 right-2 z-10 max-w-xs bg-amber-100 dark:bg-amber-950/90 border border-amber-300 dark:border-amber-800 px-2.5 py-1 rounded text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2 shadow-sm"
    >
      <span className="truncate">{label}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss AI error"
          className="hover:opacity-75 shrink-0"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  )
}

interface PlaygroundEditorProps {
  playgroundId?: string
  activeFileId?: string | null
  openFileIds?: string[]
  activeFile: TemplateFile | undefined
  content: string
  onContentChange: (value: string, fileId?: string) => void
  suggestion: string | null
  suggestionLoading: boolean
  suggestionPosition: { line: number; column: number } | null
  suggestionError?: string | null
  suggestionErrorKind?: AIErrorKind | null
  suggestionCooldownUntil?: number | null
  onDismissSuggestionError?: () => void
  onAcceptSuggestion: (editor: EditorInstance, monaco: Monaco) => void
  onRejectSuggestion: (editor: EditorInstance) => void
  onTriggerSuggestion: (
    type: string,
    editor: EditorInstance,
    fileName?: string,
    context?: FetchSuggestionContext
  ) => void
  isAIEnabled?: boolean
}

export interface EditorActiveSnapshot {
  playgroundId: string
  fileId: string
  filePath: string
  fileName: string
  language: string
  modelUri: string
  content: string
  cursorLine: number
  cursorColumn: number
  selectedText: string
  hasSelection: boolean
}

export interface PlaygroundEditorHandle {
  getSnapshot: () => EditorActiveSnapshot | null
  applyCode: (request: ApplyCodeInput) => ApplyCodeOutcome
}

interface PendingSuggestion {
  text: string
  position: { line: number; column: number }
  id: string
}

export const PlaygroundEditor = forwardRef<PlaygroundEditorHandle, PlaygroundEditorProps>(({
  playgroundId,
  activeFileId,
  openFileIds,
  activeFile,
  content,
  onContentChange,
  suggestion,
  suggestionLoading,
  suggestionPosition,
  suggestionError,
  suggestionErrorKind,
  suggestionCooldownUntil,
  onDismissSuggestionError,
  onAcceptSuggestion,
  onRejectSuggestion,
  onTriggerSuggestion,
  isAIEnabled = true,
}, ref) => {
  const editorRef = useRef<EditorInstance | null>(null)
  const monacoRef = useRef<Monaco | null>(null)
  const disposablesRef = useRef<IDisposable[]>([])
  const pendingSuggestionRef = useRef<PendingSuggestion | null>(null)
  const activeItemRef = useRef<{ item: languages.InlineCompletion; id: string } | null>(null)
  const handledIdsRef = useRef<Set<string>>(new Set())
  const isAcceptingSuggestionRef = useRef(false)
  const suggestionTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const acceptResetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Keep fresh refs for callbacks & reactive props used inside Monaco mount listeners
  const activeFileRef = useRef(activeFile)
  const playgroundIdRef = useRef(playgroundId)
  const activeFileIdRef = useRef(activeFileId)
  const openFileIdsRef = useRef(openFileIds)
  const suggestionLoadingRef = useRef(suggestionLoading)
  const isAIEnabledRef = useRef(isAIEnabled)
  const onContentChangeRef = useRef(onContentChange)
  const onAcceptSuggestionRef = useRef(onAcceptSuggestion)
  const onRejectSuggestionRef = useRef(onRejectSuggestion)
  const onTriggerSuggestionRef = useRef(onTriggerSuggestion)

  useEffect(() => {
    activeFileRef.current = activeFile
  }, [activeFile])

  useEffect(() => {
    playgroundIdRef.current = playgroundId
  }, [playgroundId])

  useEffect(() => {
    activeFileIdRef.current = activeFileId
  }, [activeFileId])

  useEffect(() => {
    openFileIdsRef.current = openFileIds
  }, [openFileIds])

  useEffect(() => {
    suggestionLoadingRef.current = suggestionLoading
  }, [suggestionLoading])

  useEffect(() => {
    isAIEnabledRef.current = isAIEnabled
  }, [isAIEnabled])

  useEffect(() => {
    onContentChangeRef.current = onContentChange
  }, [onContentChange])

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
    const formatted = formatFileName(file.filename, file.fileExtension)
    return formatted || undefined
  }, [])

  const clearPendingTimer = useCallback(() => {
    if (suggestionTimeoutRef.current) {
      clearTimeout(suggestionTimeoutRef.current)
      suggestionTimeoutRef.current = null
    }
  }, [])

  const clearAcceptResetTimer = useCallback(() => {
    if (acceptResetTimeoutRef.current) {
      clearTimeout(acceptResetTimeoutRef.current)
      acceptResetTimeoutRef.current = null
    }
  }, [])

  useImperativeHandle(ref, () => ({
    getSnapshot: () => {
      const editor = editorRef.current
      const model = editor?.getModel()
      const currentFileId = activeFileIdRef.current
      const currentPlaygroundId = playgroundIdRef.current
      if (!editor || !model || !currentFileId || !currentPlaygroundId) {
        return null
      }

      const pos = editor.getPosition()
      const selection = editor.getSelection()
      const hasSelection = Boolean(selection && !selection.isEmpty())
      const selectedText =
        hasSelection && selection ? model.getValueInRange(selection) : ""
      const formattedName = getActiveFileName() || currentFileId

      return {
        playgroundId: currentPlaygroundId,
        fileId: currentFileId,
        filePath: currentFileId,
        fileName: formattedName,
        language: model.getLanguageId(),
        modelUri: model.uri.toString(),
        content: model.getValue(),
        cursorLine: Math.max(0, (pos?.lineNumber ?? 1) - 1),
        cursorColumn: Math.max(0, (pos?.column ?? 1) - 1),
        selectedText,
        hasSelection,
      }
    },
    applyCode: (request: ApplyCodeInput) => {
      const editor = editorRef.current
      const monaco = monacoRef.current
      if (!editor || !monaco) {
        return {
          ok: false,
          reason: "editor-unavailable",
          message: "Open a file in the editor before applying code.",
        }
      }

      return applyCodeToEditorInstance({
        editor,
        currentPlaygroundId: playgroundIdRef.current,
        currentFileId: activeFileIdRef.current,
        currentFilePath: activeFileIdRef.current ?? undefined,
        currentFileName: getActiveFileName(),
        createRange: (sL, sC, eL, eC) => new monaco.Range(sL, sC, eL, eC),
        request,
      })
    },
  }), [getActiveFileName])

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

  // Clear pending timers and stale suggestions when switching files or projects
  useEffect(() => {
    clearPendingTimer()
    if (pendingSuggestionRef.current || suggestionLoadingRef.current) {
      hideInlineSuggestion()
      if (editorRef.current) {
        onRejectSuggestionRef.current(editorRef.current)
      }
    }
  }, [playgroundId, activeFileId, activeFile?.filename, activeFile?.fileExtension, clearPendingTimer, hideInlineSuggestion])

  // If AI gets toggled off, clear timers and hide any active suggestion
  useEffect(() => {
    if (!isAIEnabled) {
      clearPendingTimer()
      hideInlineSuggestion()
    }
  }, [isAIEnabled, clearPendingTimer, hideInlineSuggestion])

  const resolveLanguageForFile = useCallback((file: TemplateFile | undefined) => {
    if (!file) return "plaintext"
    if (file.fileExtension) {
      return getEditorLanguage(file.fileExtension)
    }
    const lowerName = file.filename.trim().toLowerCase()
    if (lowerName === "dockerfile") return "dockerfile"
    return getEditorLanguage("")
  }, [])

  const updateEditorLanguage = useCallback((file: TemplateFile | undefined) => {
    if (!file || !monacoRef.current || !editorRef.current) return
    const model = editorRef.current.getModel()
    if (!model) return

    const language = resolveLanguageForFile(file)
    if (model.getLanguageId() === language) return

    try {
      monacoRef.current.editor.setModelLanguage(model, language)
    } catch (error) {
      console.warn("Failed to set editor language:", error)
    }
  }, [resolveLanguageForFile])

  const handleEditorDidMount = (editor: EditorInstance, monaco: Monaco) => {
    editorRef.current = editor
    monacoRef.current = monaco
    devLog("Editor instance mounted")

    // Dispose any prior registrations if onMount runs more than once
    for (const d of disposablesRef.current) {
      d.dispose()
    }
    disposablesRef.current = []

    const disposeListener = editor.onDidDispose(() => {
      if (editorRef.current === editor) {
        editorRef.current = null
      }
    })
    disposablesRef.current.push(disposeListener)

    editor.updateOptions(defaultEditorOptions)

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
      clearAcceptResetTimer()
      pendingSuggestionRef.current = null
      activeItemRef.current = null
      onAcceptSuggestionRef.current(editor, monaco)

      acceptResetTimeoutRef.current = setTimeout(() => {
        acceptResetTimeoutRef.current = null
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
      const fileName = getActiveFileName()
      onTriggerSuggestionRef.current("completion", editor, fileName, {
        playgroundId: playgroundIdRef.current,
        filePath: activeFileIdRef.current ?? fileName,
      })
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

      // Trigger completion after smart typing/deletion filter when file has non-empty code
      const currentValue = model.getValue()
      if (currentValue.trim().length === 0) {
        return
      }

      const lineBeforeCursor = model.getValueInRange(
        new monaco.Range(position.lineNumber, 1, position.lineNumber, position.column),
      )
      const triggerDecision = evaluateEditCompletionTrigger(e.changes, lineBeforeCursor)
      if (!triggerDecision.shouldTrigger) {
        devLog("Skipping auto-trigger", { reason: triggerDecision.reason })
        return
      }

      suggestionTimeoutRef.current = setTimeout(() => {
        if (!editorRef.current || !isAIEnabledRef.current || isAcceptingSuggestionRef.current) {
          return
        }
        devLog("AI suggestion trigger activated (debounced typing)", {
          reason: triggerDecision.reason,
          delayMs: triggerDecision.delayMs,
        })
        const fileName = getActiveFileName()
        onTriggerSuggestionRef.current("completion", editorRef.current, fileName, {
          playgroundId: playgroundIdRef.current,
          filePath: activeFileIdRef.current ?? fileName,
        })
      }, triggerDecision.delayMs)
    })
    disposablesRef.current.push(contentListener)

    updateEditorLanguage(activeFileRef.current)
  }

  const activeFileName = activeFile?.filename
  const activeFileExt = activeFile?.fileExtension

  useEffect(() => {
    updateEditorLanguage(activeFileRef.current)
  }, [activeFileId, activeFileName, activeFileExt, updateEditorLanguage])

  // Dispose only obsolete models belonging to the current playground; keep all open/active models intact
  const openFileIdsKey = (openFileIds ?? []).join("\0")

  useEffect(() => {
    const monaco = monacoRef.current
    const editor = editorRef.current
    if (!monaco || !playgroundId) return

    const prefixUri = monaco.Uri.parse(getPlaygroundModelPrefix(playgroundId)).toString()
    const activeModel = editor?.getModel() ?? null
    const openUris = new Set(
      (openFileIdsRef.current ?? []).map((fid) =>
        monaco.Uri.parse(buildPlaygroundModelPath(playgroundId, fid)).toString()
      )
    )

    for (const model of monaco.editor.getModels()) {
      const modelUri = model.uri.toString()
      if (
        modelUri.startsWith(prefixUri) &&
        !openUris.has(modelUri) &&
        model !== activeModel
      ) {
        model.dispose()
      }
    }
  }, [playgroundId, openFileIdsKey])

  // Dispose models belonging to a previous project when switching playgroundId
  useEffect(() => {
    return () => {
      const monaco = monacoRef.current
      if (!monaco || !playgroundId) return

      const prefixUri = monaco.Uri.parse(getPlaygroundModelPrefix(playgroundId)).toString()
      const activeModel = editorRef.current?.getModel() ?? null
      for (const model of monaco.editor.getModels()) {
        if (model.uri.toString().startsWith(prefixUri) && model !== activeModel) {
          model.dispose()
        }
      }
    }
  }, [playgroundId])

  // Dispose listeners, commands, providers, and refs strictly on component unmount
  useEffect(() => {
    return () => {
      clearPendingTimer()
      clearAcceptResetTimer()
      pendingSuggestionRef.current = null
      activeItemRef.current = null

      for (const d of disposablesRef.current) {
        d.dispose()
      }
      disposablesRef.current = []
      editorRef.current = null
      monacoRef.current = null
    }
  }, [clearPendingTimer, clearAcceptResetTimer])

  const handleEditorChange = useCallback((value: string | undefined) => {
    const targetFileId = activeFileIdRef.current ?? undefined
    onContentChangeRef.current(value || "", targetFileId)
  }, [])

  const hasActiveSuggestion = Boolean(suggestion && suggestionPosition && !suggestionLoading)
  const modelPath = activeFileId
    ? buildPlaygroundModelPath(playgroundId, activeFileId)
    : undefined

  return (
    <div className="h-full w-full min-w-0 min-h-0 overflow-hidden relative">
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

      {/* Non-intrusive error / rate-limit cooldown indicator */}
      {!suggestionLoading && !hasActiveSuggestion && suggestionError && (
        <AIErrorStatusBadge
          error={suggestionError}
          errorKind={suggestionErrorKind}
          cooldownUntil={suggestionCooldownUntil}
          onDismiss={onDismissSuggestionError}
        />
      )}

      <Editor
        height="100%"
        path={modelPath}
        value={content}
        onChange={handleEditorChange}
        onMount={handleEditorDidMount}
        language={resolveLanguageForFile(activeFile)}
        options={defaultEditorOptions}
      />
    </div>
  )
})

PlaygroundEditor.displayName = "PlaygroundEditor"
