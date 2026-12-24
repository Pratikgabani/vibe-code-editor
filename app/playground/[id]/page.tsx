"use client";

import React, { useRef } from "react";
import { useState, useCallback } from "react";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarTrigger } from "@/components/ui/sidebar";
import { TemplateFileTree } from "@/modules/playground/components/playground-explorer";
import type { TemplateFile } from "@/modules/playground/lib/path-to-json";
import { useParams } from "next/navigation";
import Link from "next/link";
// import { toast } from "sonner";
import { toast } from "@/components/ui/toast";
import {
  FileText,
  FolderOpen,
  AlertCircle,
  Save,
  X,
  Settings,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { usePanelRef } from "react-resizable-panels";
import WebContainerPreview from "@/modules/webcontainers/components/webcontainer-preview";
import type { TerminalRef } from "@/modules/webcontainers/components/terminal";
import {LoadingStep} from "@/modules/playground/components/loadingStep";
import {
  PlaygroundEditor,
  type PlaygroundEditorHandle,
} from "@/modules/playground/components/playground-editor";
import ToggleAI from "@/modules/playground/components/toggle-ai";
import { useFileExplorer } from "@/modules/playground/hooks/useFileExplorer";
import { usePlayground } from "@/modules/playground/hooks/usePlayground";
import { useAISuggestions } from "@/modules/playground/hooks/useAISuggestion";
import { useAIChat } from "@/modules/playground/hooks/useAIChat";
import { useWebContainer } from "@/modules/webcontainers/hooks/useWebContainer";
import type { TemplateFolder } from "@/modules/playground/lib/path-to-json";
import { buildSaveBatchTree } from "@/modules/playground/lib/workspace-save";
import {
  createAsyncOperationQueue,
  formatFileName,
} from "@/modules/playground/lib/path-utils";
import {
  sanitizeTerminalCommand,
  type ApplyCodeInput,
  type ApplyCodeOutcome,
} from "@/modules/playground/lib/ai-chat-utils";
import { getEditorLanguage, getSaveShortcutAction } from "@/modules/playground/lib/editor-config";
import { ConfirmationDialog } from "@/modules/playground/components/dialogs/confirmation-dialog";

const MainPlaygroundPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();

  // UI state
  const [confirmationDialog, setConfirmationDialog] = useState({
    isOpen: false,
    title: "",
    description: "",
    onConfirm: () => {},
    onCancel: () => {},
  });

  const [isPreviewVisible, setIsPreviewVisible] = useState(true);

  // Custom hooks
  const {
    playgroundData,
    templateData,
    isLoading,
    error,
    isSaving,
    saveStatus,
    saveError,
    loadPlayground,
    saveTemplateData,
  } = usePlayground(id);
  const aiSuggestions = useAISuggestions();
  const aiChat = useAIChat(id);
  const editorHandleRef = useRef<PlaygroundEditorHandle | null>(null);
  const terminalHandleRef = useRef<TerminalRef | null>(null);
  const {
    playgroundId: explorerPlaygroundId,
    templateData: explorerTemplateData,
    activeFileId,
    closeAllFiles,
    openFile,
    closeFile,
    updateFileContent,
    handleAddFile,
    handleAddFolder,
    handleDeleteFile,
    handleDeleteFolder,
    handleRenameFile,
    handleRenameFolder,
    openFiles,
    containerSyncError,
    resetExplorer,
    initializeWorkspace,
    markFilesSaved,
    recordContainerSyncFailure,
    reconcileContainer,
    setActiveFileId,
  } = useFileExplorer();

  const {
    serverUrl,
    setServerUrl,
    sessionId,
    isLoading: containerLoading,
    error: containerError,
    instance,
    writeFileSync,
    retryBoot,
  } = useWebContainer({
    playgroundId: id,
    templateData: templateData ?? { folderName: "Root", items: [] },
  });

  const previewPanelRef = usePanelRef();
  const handleTogglePreviewVisibility = useCallback(() => {
    setIsPreviewVisible((prev) => {
      const next = !prev;
      if (next) {
        previewPanelRef.current?.expand();
      } else {
        previewPanelRef.current?.collapse();
      }
      return next;
    });
  }, [previewPanelRef]);

  const workspaceQueueRef = useRef(createAsyncOperationQueue());
  const resetAIForProject = aiSuggestions.resetForProject;

  // Reset Zustand explorer & AI suggestion state whenever project ID changes or playground unmounts
  React.useEffect(() => {
    resetExplorer(id);
    resetAIForProject(id);

    return () => {
      resetExplorer("");
    };
  }, [id, resetExplorer, resetAIForProject]);

  // Hydrate Zustand workspace once the active playground's templateData finishes loading
  React.useEffect(() => {
    if (!isLoading && templateData) {
      initializeWorkspace(id, templateData);
    }
  }, [id, isLoading, templateData, initializeWorkspace]);

  // Create serialized wrapper functions that coordinate DB persistence and WebContainer FS sync
  const wrappedHandleAddFile = useCallback(
    (newFile: TemplateFile, parentPath: string) => {
      return workspaceQueueRef.current.enqueue(() =>
        handleAddFile(newFile, parentPath, writeFileSync, instance, saveTemplateData)
      );
    },
    [handleAddFile, writeFileSync, instance, saveTemplateData]
  );

  const wrappedHandleAddFolder = useCallback(
    (newFolder: TemplateFolder, parentPath: string) => {
      return workspaceQueueRef.current.enqueue(() =>
        handleAddFolder(newFolder, parentPath, instance, saveTemplateData)
      );
    },
    [handleAddFolder, instance, saveTemplateData]
  );

  const wrappedHandleDeleteFile = useCallback(
    (file: TemplateFile, parentPath: string) => {
      return workspaceQueueRef.current.enqueue(() =>
        handleDeleteFile(file, parentPath, saveTemplateData, instance)
      );
    },
    [handleDeleteFile, saveTemplateData, instance]
  );

  const wrappedHandleDeleteFolder = useCallback(
    (folder: TemplateFolder, parentPath: string) => {
      return workspaceQueueRef.current.enqueue(() =>
        handleDeleteFolder(folder, parentPath, saveTemplateData, instance)
      );
    },
    [handleDeleteFolder, saveTemplateData, instance]
  );

  const wrappedHandleRenameFile = useCallback(
    (
      file: TemplateFile,
      newFilename: string,
      newExtension: string,
      parentPath: string
    ) => {
      return workspaceQueueRef.current.enqueue(() =>
        handleRenameFile(
          file,
          newFilename,
          newExtension,
          parentPath,
          saveTemplateData,
          instance
        )
      );
    },
    [handleRenameFile, saveTemplateData, instance]
  );

  const wrappedHandleRenameFolder = useCallback(
    (folder: TemplateFolder, newFolderName: string, parentPath: string) => {
      return workspaceQueueRef.current.enqueue(() =>
        handleRenameFolder(folder, newFolderName, parentPath, saveTemplateData, instance)
      );
    },
    [handleRenameFolder, saveTemplateData, instance]
  );

  const activeFile = openFiles.find((file) => file.id === activeFileId);
  const hasUnsavedChanges = openFiles.some((file) => file.hasUnsavedChanges);

  const handleFileSelect = (file: TemplateFile, filePath?: string) => {
    openFile(file, filePath);
  };

  const handleRetryContainerSync = useCallback(() => {
    return workspaceQueueRef.current.enqueue(() => reconcileContainer(instance, id));
  }, [reconcileContainer, instance, id]);

  const saveFilesForIds = useCallback(
    (requestedIds: string[]): Promise<void> => {
      if (requestedIds.length === 0) return Promise.resolve();

      const executeSave = async () => {
        const state = useFileExplorer.getState();
        if (!state.playgroundId || state.playgroundId !== id || !state.templateData) {
          return;
        }

        const requestedSet = new Set(requestedIds);
        const targetFiles = state.openFiles.filter((f) => requestedSet.has(f.id));
        if (targetFiles.length === 0) return;

        const { updatedTree, filesToSync, missingFiles } = buildSaveBatchTree(
          state.templateData,
          targetFiles
        );

        if (filesToSync.length === 0) {
          if (missingFiles.length > 0) {
            toast.add({
              type: "error",
              title: `Could not find path for: ${missingFiles.map((m) => m.label).join(", ")}`,
            });
          }
          return;
        }

        try {
          // Persist the single atomic TemplateFolder snapshot to MongoDB before marking saved
          await saveTemplateData(updatedTree, {
            silentSuccessToast: true,
            silentErrorToast: true,
          });
        } catch (err) {
          if (useFileExplorer.getState().playgroundId === id) {
            toast.add({
              type: "error",
              title:
                filesToSync.length === 1
                  ? `Failed to save ${filesToSync[0].label}`
                  : `Failed to save ${filesToSync.length} file(s)`,
            });
          }
          throw err;
        }

        if (useFileExplorer.getState().playgroundId !== id) {
          return;
        }

        // Only update originalContent/hasUnsavedChanges after DB persistence succeeds
        markFilesSaved(
          id,
          filesToSync.map((f) => ({ id: f.id, content: f.content })),
          updatedTree
        );

        // Sync saved files to WebContainer FS if an instance is active
        const webContainerFailed: string[] = [];
        if (instance && writeFileSync) {
          for (const item of filesToSync) {
            try {
              await writeFileSync(item.filePath, item.content);
            } catch (syncError) {
              console.error(`Error syncing ${item.filePath} to WebContainer:`, syncError);
              webContainerFailed.push(item.label);
            }
          }
        }

        if (missingFiles.length > 0) {
          toast.add({
            type: "error",
            title: `Saved ${filesToSync.length} file(s), but missing path for: ${missingFiles
              .map((m) => m.label)
              .join(", ")}`,
          });
        } else if (webContainerFailed.length > 0) {
          const msg = `Saved to database, but container sync failed for: ${webContainerFailed.join(", ")}`;
          recordContainerSyncFailure(id, msg);
          toast.add({
            type: "error",
            title: msg,
          });
        } else if (filesToSync.length === 1) {
          toast.add({
            type: "success",
            title: `Saved ${filesToSync[0].label}`,
          });
        } else {
          toast.add({
            type: "success",
            title: `Saved ${filesToSync.length} file(s)`,
          });
        }
      };

      return workspaceQueueRef.current.enqueue(executeSave);
    },
    [id, instance, writeFileSync, saveTemplateData, markFilesSaved, recordContainerSyncFailure]
  );

  const handleSave = useCallback(
    async (fileId?: string) => {
      const targetFileId = fileId || useFileExplorer.getState().activeFileId;
      if (!targetFileId) return;

      await saveFilesForIds([targetFileId]);
    },
    [saveFilesForIds]
  );

  const handleSaveAll = useCallback(async () => {
    const unsavedFiles = useFileExplorer
      .getState()
      .openFiles.filter((f) => f.hasUnsavedChanges);

    if (unsavedFiles.length === 0) {
      toast.add({
        type: "info",
        title: "No unsaved changes",
      });
      return;
    }

    await saveFilesForIds(unsavedFiles.map((f) => f.id));
  }, [saveFilesForIds]);

  const handleSaveRef = useRef(handleSave);
  const handleSaveAllRef = useRef(handleSaveAll);
  const confirmationOpenRef = useRef(confirmationDialog.isOpen);

  React.useEffect(() => {
    handleSaveRef.current = handleSave;
  }, [handleSave]);

  React.useEffect(() => {
    handleSaveAllRef.current = handleSaveAll;
  }, [handleSaveAll]);

  React.useEffect(() => {
    confirmationOpenRef.current = confirmationDialog.isOpen;
  }, [confirmationDialog.isOpen]);

  const handleEditorContentChange = useCallback(
    (value: string, fileId?: string) => {
      const targetId = fileId ?? useFileExplorer.getState().activeFileId;
      if (targetId) {
        updateFileContent(targetId, value);
      }
    },
    [updateFileContent]
  );

  const openFileIds = React.useMemo(
    () => openFiles.map((f) => f.id),
    [openFiles]
  );

  // Add stable window listener for Ctrl/Cmd+S (Save) and Ctrl/Cmd+Shift+S (Save All)
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const hasOpenDialog =
        confirmationOpenRef.current ||
        Boolean(
          document.querySelector(
            '[role="dialog"]:not([data-non-modal="true"]), [role="alertdialog"]'
          )
        );
      const decision = getSaveShortcutAction(e, hasOpenDialog);
      if (decision.preventDefault) {
        e.preventDefault();
      }
      if (decision.action === "save-all") {
        void handleSaveAllRef.current().catch(() => {});
      } else if (decision.action === "save") {
        void handleSaveRef.current().catch(() => {});
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleGetEditorSnapshot = useCallback(() => {
    return editorHandleRef.current?.getSnapshot() ?? null;
  }, []);

  const handleApplyChatCode = useCallback(
    (request: ApplyCodeInput): ApplyCodeOutcome => {
      if (!editorHandleRef.current) {
        return {
          ok: false,
          reason: "editor-unavailable",
          message: "Open a file in the editor before applying code.",
        };
      }
      return editorHandleRef.current.applyCode(request);
    },
    []
  );

  const handleTerminalReady = useCallback((handle: TerminalRef | null) => {
    terminalHandleRef.current = handle;
  }, []);

  const handleInsertTerminalCommand = useCallback(
    (rawCommand: string) => {
      const sanitized = sanitizeTerminalCommand(rawCommand);
      if (!sanitized.ok) {
        toast.add({ type: "error", title: sanitized.error });
        return;
      }

      if (!isPreviewVisible) {
        previewPanelRef.current?.expand();
        setIsPreviewVisible(true);
      }

      const terminal = terminalHandleRef.current;
      if (!terminal) {
        toast.add({
          type: "error",
          title: "Terminal is not ready yet. Copy the command instead.",
        });
        return;
      }

      const inserted = terminal.insertCommand(sanitized.command);
      if (!inserted) {
        toast.add({
          type: "error",
          title: "Unable to pre-fill command in terminal.",
        });
        return;
      }

      toast.add({
        type: "info",
        title: "Command inserted in terminal — press Enter to run.",
      });
    },
    [isPreviewVisible, previewPanelRef]
  );

  const activeFileFallback = React.useMemo(() => {
    if (!activeFile) return null;
    const formattedName = formatFileName(activeFile.filename, activeFile.fileExtension);
    return {
      filePath: activeFile.id,
      fileName: formattedName,
      language: activeFile.fileExtension
        ? getEditorLanguage(activeFile.fileExtension)
        : "plaintext",
      content: activeFile.content,
    };
  }, [activeFile]);

  // Error state
  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-4rem)] p-4">
        <AlertCircle className="h-12 w-12 text-red-500 mb-4" />
        <h2 className="text-xl font-semibold text-red-600 mb-2">
          Something went wrong
        </h2>
        <p className="text-gray-600 mb-4">{error}</p>
        <div className="flex items-center gap-2">
          <Button onClick={() => void loadPlayground()} variant="destructive">
            Try Again
          </Button>
          <Button render={<Link href="/dashboard" />} variant="outline">
            Back to Dashboard
          </Button>
        </div>
      </div>
    );
  }

  // Loading state
  if (isLoading) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-4rem)] p-4">
        <div className="w-full max-w-md p-6 rounded-lg shadow-sm border">
          <h2 className="text-xl font-semibold mb-6 text-center">
            Loading Playground
          </h2>
          <div className="mb-8">
            <LoadingStep
              currentStep={1}
              step={1}
              label="Loading playground data"
            />
            <LoadingStep
              currentStep={2}
              step={2}
              label="Setting up environment"
            />
            <LoadingStep currentStep={3} step={3} label="Ready to code" />
          </div>
        </div>
      </div>
    );
  }

  // No template data
  if (!templateData) {
    return (
      <div className="flex flex-col items-center justify-center h-[calc(100vh-4rem)] p-4">
        <FolderOpen className="h-12 w-12 text-amber-500 mb-4" />
        <h2 className="text-xl font-semibold text-amber-600 mb-2">
          No template data available
        </h2>
        <div className="flex items-center gap-2">
          <Button onClick={() => void loadPlayground()} variant="outline">
            Reload Template
          </Button>
          <Button render={<Link href="/dashboard" />} variant="ghost">
            Back to Dashboard
          </Button>
        </div>
      </div>
    );
  }

  const activeTemplateData =
    explorerPlaygroundId === id ? (explorerTemplateData ?? templateData) : templateData;

  return (
    <TooltipProvider>
      <>
        <TemplateFileTree
          data={activeTemplateData}
          onFileSelect={handleFileSelect}
          selectedFile={activeFile}
          selectedFileId={activeFileId}
          title="File Explorer"
          onAddFile={wrappedHandleAddFile}
          onAddFolder={wrappedHandleAddFolder}
          onDeleteFile={wrappedHandleDeleteFile}
          onDeleteFolder={wrappedHandleDeleteFolder}
          onRenameFile={wrappedHandleRenameFile}
          onRenameFolder={wrappedHandleRenameFolder}
        />

        <SidebarInset>
          <header className="flex h-16 shrink-0 items-center gap-2 border-b px-4">
            <SidebarTrigger className="-ml-1" />
            <Separator orientation="vertical" className="mr-2 h-4" />

            <div className="flex flex-1 items-center gap-2">
              <div className="flex flex-col flex-1">
                <h1 className="text-sm font-medium">
                  {playgroundData?.title || "Code Playground"}
                </h1>
                <p className="text-xs text-muted-foreground">
                  {openFiles.length} file(s) open
                  {isSaving && " • Saving..."}
                  {!isSaving && saveStatus === "error" && (
                    <span className="text-red-500" title={saveError ?? undefined}>
                      {" • Save failed"}
                    </span>
                  )}
                  {!isSaving && saveStatus !== "error" && hasUnsavedChanges && " • Unsaved changes"}
                  {!isSaving && saveStatus === "saved" && !hasUnsavedChanges && " • Saved"}
                </p>
              </div>

              <div className="flex items-center gap-1">
                {containerSyncError && (
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => {
                      void handleRetryContainerSync().catch(() => {});
                    }}
                    title={containerSyncError}
                  >
                    Retry Sync
                  </Button>
                )}

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          void handleSave().catch(() => {});
                        }}
                        disabled={!activeFile || !activeFile.hasUnsavedChanges || isSaving}
                      />
                    }
                  >
                    <Save className="h-4 w-4" />
                  </TooltipTrigger>
                  <TooltipContent>Save (Ctrl+S)</TooltipContent>
                </Tooltip>

                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          void handleSaveAll().catch(() => {});
                        }}
                        disabled={!hasUnsavedChanges || isSaving}
                      />
                    }
                  >
                    <Save className="h-4 w-4" /> All
                  </TooltipTrigger>
                  <TooltipContent>Save All (Ctrl+Shift+S)</TooltipContent>
                </Tooltip>

                <ToggleAI
                  playgroundId={id}
                  isEnabled={aiSuggestions.isEnabled}
                  onToggle={aiSuggestions.toggleEnabled}
                  suggestionLoading={aiSuggestions.isLoading}
                  messages={aiChat.messages}
                  isChatStreaming={aiChat.isStreaming}
                  chatError={aiChat.error}
                  chatCooldownUntil={aiChat.cooldownUntil}
                  onSendMessage={aiChat.sendMessage}
                  onStopGeneration={aiChat.stopGeneration}
                  onRetryLastMessage={aiChat.retryLastMessage}
                  onClearConversation={aiChat.clearConversation}
                  onDismissChatError={aiChat.dismissError}
                  getEditorSnapshot={handleGetEditorSnapshot}
                  onApplyCode={handleApplyChatCode}
                  onInsertTerminalCommand={handleInsertTerminalCommand}
                  activeFileFallback={activeFileFallback}
                />

                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={<Button size="sm" variant="outline" />}
                  >
                    <Settings className="h-4 w-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={handleTogglePreviewVisibility}>
                      {isPreviewVisible ? "Hide" : "Show"} Preview
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={closeAllFiles}>
                      Close All Files
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </div>
          </header>

          <div className="h-[calc(100vh-4rem)]">
            <ResizablePanelGroup orientation="horizontal" className="h-full">
              <ResizablePanel defaultSize={50} minSize={20}>
                {openFiles.length > 0 ? (
                  <div className="h-full flex flex-col">
                    {/* File Tabs */}
                    <div className="border-b bg-muted/30">
                      <Tabs
                        value={activeFileId || ""}
                        onValueChange={setActiveFileId}
                      >
                        <div className="flex items-center justify-between px-4 py-2">
                          <TabsList className="h-8 bg-transparent p-0">
                            {openFiles.map((file) => (
                              <TabsTrigger
                                key={file.id}
                                value={file.id}
                                className="relative h-8 px-3 data-[state=active]:bg-background data-[state=active]:shadow-sm group"
                              >
                                <div className="flex items-center gap-2">
                                  <FileText className="h-3 w-3" />
                                  <span>
                                    {formatFileName(file.filename, file.fileExtension)}
                                  </span>
                                  {file.hasUnsavedChanges && (
                                    <span className="h-2 w-2 rounded-full bg-orange-500" />
                                  )}
                                  <span
                                    className="ml-2 h-4 w-4 hover:bg-destructive hover:text-destructive-foreground rounded-sm flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      closeFile(file.id);
                                    }}
                                  >
                                    <X className="h-3 w-3" />
                                  </span>
                                </div>
                              </TabsTrigger>
                            ))}
                          </TabsList>

                          {openFiles.length > 1 && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={closeAllFiles}
                              className="h-6 px-2 text-xs"
                            >
                              Close All
                            </Button>
                          )}
                        </div>
                      </Tabs>
                    </div>

                    {/* Monaco Editor */}
                    <div className="flex-1 min-h-0">
                      <PlaygroundEditor
                        ref={editorHandleRef}
                        playgroundId={id}
                        activeFileId={activeFileId}
                        openFileIds={openFileIds}
                        activeFile={activeFile}
                        content={activeFile?.content || ""}
                        onContentChange={handleEditorContentChange}
                        suggestion={aiSuggestions.suggestion}
                        suggestionLoading={aiSuggestions.isLoading}
                        suggestionPosition={aiSuggestions.position}
                        suggestionError={aiSuggestions.error}
                        suggestionErrorKind={aiSuggestions.errorKind}
                        suggestionCooldownUntil={aiSuggestions.cooldownUntil}
                        onDismissSuggestionError={aiSuggestions.dismissError}
                        onAcceptSuggestion={aiSuggestions.acceptSuggestion}
                        onRejectSuggestion={aiSuggestions.rejectSuggestion}
                        onTriggerSuggestion={aiSuggestions.fetchSuggestion}
                        isAIEnabled={aiSuggestions.isEnabled}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col h-full items-center justify-center text-muted-foreground gap-4">
                    <FileText className="h-16 w-16 text-gray-300" />
                    <div className="text-center">
                      <p className="text-lg font-medium">No files open</p>
                      <p className="text-sm text-gray-500">
                        Select a file from the sidebar to start editing
                      </p>
                    </div>
                  </div>
                )}
              </ResizablePanel>

              <ResizableHandle className={isPreviewVisible ? "" : "hidden"} />

              <ResizablePanel
                panelRef={previewPanelRef}
                defaultSize={50}
                collapsible
                collapsedSize={0}
                minSize={20}
                className={isPreviewVisible ? "" : "hidden"}
              >
                <WebContainerPreview
                  playgroundId={id}
                  playgroundLoading={isLoading}
                  templateData={activeTemplateData}
                  instance={instance}
                  writeFileSync={writeFileSync}
                  isLoading={containerLoading}
                  error={containerError}
                  serverUrl={serverUrl}
                  onServerUrlChange={setServerUrl}
                  sessionId={sessionId}
                  onRetryBoot={retryBoot}
                  onReconcileAfterMount={async () => {
                    await handleRetryContainerSync();
                  }}
                  isVisible={isPreviewVisible}
                  forceResetup={false}
                  onTerminalReady={handleTerminalReady}
                />
              </ResizablePanel>
            </ResizablePanelGroup>
          </div>
        </SidebarInset>

      <ConfirmationDialog
      isOpen={confirmationDialog.isOpen}
      title={confirmationDialog.title}
      description={confirmationDialog.description}
      onConfirm={confirmationDialog.onConfirm}
      onCancel={confirmationDialog.onCancel}
      setIsOpen={(open) => setConfirmationDialog((prev) => ({ ...prev, isOpen: open }))}
      />
      </>
    </TooltipProvider>
  );
};

export default MainPlaygroundPage;