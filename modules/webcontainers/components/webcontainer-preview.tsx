"use client";

import React, { useEffect, useState, useRef, useCallback } from "react";
import type { TemplateFolder } from "@/modules/playground/lib/path-to-json";
import { CheckCircle, Loader2, RefreshCw, RotateCcw, XCircle } from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { WebContainer } from "@webcontainer/api";
import TerminalComponent, { type TerminalRef } from "./terminal";
import { useFileExplorer } from "@/modules/playground/hooks/useFileExplorer";
import {
  webContainerManager,
  type TrackedProcess,
  type WebContainerRuntimeLike,
} from "@/modules/webcontainers/lib/webcontainer-manager";
import {
  executePreviewSetup,
  type SetupMode,
} from "@/modules/webcontainers/lib/preview-runner";

interface WebContainerPreviewProps {
  playgroundId: string;
  playgroundLoading: boolean;
  templateData: TemplateFolder | null;
  serverUrl: string | null;
  onServerUrlChange: (url: string | null) => void;
  sessionId: number;
  isLoading: boolean;
  error: string | null;
  instance: WebContainer | null;
  writeFileSync: (path: string, content: string) => Promise<void>;
  onRetryBoot?: () => Promise<void>;
  onReconcileAfterMount?: () => Promise<void>;
  isVisible?: boolean;
  forceResetup?: boolean;
  onTerminalReady?: (handle: TerminalRef | null) => void;
}

const WebContainerPreview: React.FC<WebContainerPreviewProps> = ({
  playgroundId,
  playgroundLoading,
  templateData,
  serverUrl,
  onServerUrlChange,
  sessionId,
  error,
  instance,
  isLoading,
  onRetryBoot,
  onReconcileAfterMount,
  isVisible = true,
  forceResetup = false,
  onTerminalReady,
}) => {
  const [currentStep, setCurrentStep] = useState(0);
  const totalSteps = 4;
  const [setupError, setSetupError] = useState<string | null>(null);
  const [isSetupInProgress, setIsSetupInProgress] = useState(false);

  const terminalRef = useRef<TerminalRef | null>(null);
  const assignTerminalRef = useCallback(
    (handle: TerminalRef | null) => {
      terminalRef.current = handle;
      onTerminalReady?.(handle);
    },
    [onTerminalReady]
  );
  const startedSessionKeyRef = useRef<string>("");
  const activeProcessesRef = useRef<Set<TrackedProcess>>(new Set());
  const activeUnsubscribersRef = useRef<Set<() => void>>(new Set());
  const templateDataRef = useRef<TemplateFolder | null>(templateData);
  const onServerUrlChangeRef = useRef(onServerUrlChange);

  useEffect(() => {
    templateDataRef.current = templateData;
  }, [templateData]);

  useEffect(() => {
    onServerUrlChangeRef.current = onServerUrlChange;
  }, [onServerUrlChange]);

  const stopOwnedResources = useCallback(() => {
    for (const unsub of activeUnsubscribersRef.current) {
      try {
        unsub();
      } catch {
        // ignore
      }
    }
    activeUnsubscribersRef.current.clear();

    for (const proc of activeProcessesRef.current) {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }
    activeProcessesRef.current.clear();
  }, []);

  const startSetup = useCallback(
    async (mode: SetupMode, targetInstance: WebContainer, targetPlaygroundId: string, targetSessionId: number) => {
      if (
        !targetInstance ||
        !targetPlaygroundId ||
        targetSessionId <= 0 ||
        !webContainerManager.isSessionActive(targetSessionId)
      ) {
        return;
      }

      setIsSetupInProgress(true);
      setSetupError(null);
      onServerUrlChangeRef.current(null);

      await executePreviewSetup({
        manager: webContainerManager,
        instance: targetInstance as unknown as WebContainerRuntimeLike,
        playgroundId: targetPlaygroundId,
        sessionId: targetSessionId,
        mode,
        activeProcesses: activeProcessesRef.current,
        activeUnsubscribers: activeUnsubscribersRef.current,
        getLatestTemplateData: () => {
          const storeState = useFileExplorer.getState();
          if (storeState.playgroundId === targetPlaygroundId && storeState.templateData) {
            return storeState.templateData;
          }
          return templateDataRef.current;
        },
        onReconcileAfterMount: async () => {
          if (onReconcileAfterMount) {
            await onReconcileAfterMount();
            return;
          }
          await useFileExplorer
            .getState()
            .reconcileContainer(
              targetInstance as unknown as Parameters<
                ReturnType<typeof useFileExplorer.getState>["reconcileContainer"]
              >[0],
              targetPlaygroundId
            );
        },
        onClearPendingContainerState: () => {
          useFileExplorer.getState().clearContainerSyncError(targetPlaygroundId);
        },
        onStepChange: (step, partialState) => {
          if (!webContainerManager.isSessionActive(targetSessionId)) return;
          setCurrentStep(step);
          if (partialState.ready) {
            setIsSetupInProgress(false);
          }
        },
        onTerminalOutput: (data, msgSessionId) => {
          terminalRef.current?.writeToTerminal(data, msgSessionId);
        },
        onServerReady: (url) => {
          if (!webContainerManager.isSessionActive(targetSessionId)) return;
          onServerUrlChangeRef.current(url);
          setSetupError(null);
          setIsSetupInProgress(false);
        },
        onError: (message) => {
          if (!webContainerManager.isSessionActive(targetSessionId)) return;
          setSetupError(message);
          setIsSetupInProgress(false);
        },
      });
    },
    [onReconcileAfterMount]
  );

  // Trigger initial setup once per (playgroundId, sessionId) when instance and templateData are ready
  useEffect(() => {
    if (!instance || !playgroundId || sessionId <= 0 || playgroundLoading || !templateData) {
      return;
    }

    const sessionKey = `${playgroundId}:${sessionId}`;
    if (startedSessionKeyRef.current === sessionKey && !forceResetup) {
      return;
    }

    startedSessionKeyRef.current = sessionKey;
    const timer = setTimeout(() => {
      if (webContainerManager.isSessionActive(sessionId)) {
        void startSetup("full", instance, playgroundId, sessionId);
      }
    }, 0);

    return () => {
      clearTimeout(timer);
    };
  }, [instance, playgroundId, sessionId, playgroundLoading, templateData, forceResetup, startSetup]);

  // Clean up local process/listener references if preview unmounts or session switches
  useEffect(() => {
    return () => {
      stopOwnedResources();
    };
  }, [sessionId, stopOwnedResources]);

  // Refit terminal when preview panel transitions back to visible
  useEffect(() => {
    if (isVisible) {
      terminalRef.current?.fitTerminal();
    }
  }, [isVisible]);

  const handleRestartServer = () => {
    if (!instance || !playgroundId || sessionId <= 0 || isSetupInProgress) return;
    void startSetup("restart-server", instance, playgroundId, sessionId);
  };

  const handleReinstall = () => {
    if (!instance || !playgroundId || sessionId <= 0 || isSetupInProgress) return;
    void startSetup("reinstall", instance, playgroundId, sessionId);
  };

  const handleRetryBoot = () => {
    startedSessionKeyRef.current = "";
    setSetupError(null);
    setCurrentStep(0);
    if (onRetryBoot) {
      void onRetryBoot();
    }
  };

  const getStepIcon = (stepIndex: number) => {
    if (stepIndex < currentStep) {
      return <CheckCircle className="h-5 w-5 text-green-500" />;
    }
    if (stepIndex === currentStep) {
      return <Loader2 className="h-5 w-5 animate-spin text-blue-500" />;
    }
    return <div className="h-5 w-5 rounded-full border-2 border-gray-300" />;
  };

  const getStepText = (stepIndex: number, label: string) => {
    const isActive = stepIndex === currentStep;
    const isComplete = stepIndex < currentStep;

    return (
      <span
        className={`text-sm font-medium ${
          isComplete ? "text-green-600" : isActive ? "text-blue-600" : "text-gray-500"
        }`}
      >
        {label}
      </span>
    );
  };

  const activeError = error || setupError;

  return (
    <div className="h-full w-full flex flex-col">
      {/* Top Preview / Bootstrap / Error Region */}
      <div className="flex-1 flex flex-col min-h-0">
        {activeError ? (
          <div className="flex-1 flex items-center justify-center p-4">
            <div className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 p-6 rounded-lg max-w-md w-full space-y-4">
              <div className="flex items-center gap-2">
                <XCircle className="h-5 w-5 shrink-0" />
                <h3 className="font-semibold">WebContainer Runtime Error</h3>
              </div>
              <p className="text-sm wrap-break-word">{activeError}</p>
              <div className="flex flex-wrap gap-2">
                {error && onRetryBoot && (
                  <Button size="sm" variant="destructive" onClick={handleRetryBoot}>
                    <RotateCcw className="h-4 w-4 mr-1" />
                    Retry Boot
                  </Button>
                )}
                {instance && !error && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={handleRestartServer}
                      disabled={isSetupInProgress}
                    >
                      <RefreshCw className="h-4 w-4 mr-1" />
                      Restart Server
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={handleReinstall}
                      disabled={isSetupInProgress}
                    >
                      <RotateCcw className="h-4 w-4 mr-1" />
                      Reinstall Dependencies
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : serverUrl ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="flex items-center justify-between px-3 py-1.5 border-b bg-muted/30 text-xs">
              <span className="truncate text-muted-foreground">{serverUrl}</span>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={handleRestartServer}
                  disabled={isSetupInProgress}
                  title="Restart development server"
                >
                  <RefreshCw className="h-3 w-3 mr-1" />
                  Restart
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={handleReinstall}
                  disabled={isSetupInProgress}
                  title="Clean reinstall dependencies and restart"
                >
                  <RotateCcw className="h-3 w-3 mr-1" />
                  Reinstall
                </Button>
              </div>
            </div>
            <iframe
              src={serverUrl}
              className="w-full flex-1 border-none"
              title="WebContainer Preview"
            />
          </div>
        ) : isLoading || playgroundLoading ? (
          <div className="flex-1 flex items-center justify-center p-4">
            <div className="text-center space-y-4 max-w-md p-6 rounded-lg bg-gray-50 dark:bg-gray-900">
              <Loader2 className="h-10 w-10 animate-spin text-primary mx-auto" />
              <h3 className="text-lg font-medium">Initializing WebContainer</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Setting up the environment for your project...
              </p>
            </div>
          </div>
        ) : (
          <div className="flex-1 flex items-center justify-center p-4">
            <div className="w-full max-w-md p-6 rounded-lg bg-white dark:bg-zinc-800 shadow-sm">
              <Progress value={(currentStep / totalSteps) * 100} className="h-2 mb-6" />
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  {getStepIcon(1)}
                  {getStepText(1, "Transforming template data")}
                </div>
                <div className="flex items-center gap-3">
                  {getStepIcon(2)}
                  {getStepText(2, "Mounting files")}
                </div>
                <div className="flex items-center gap-3">
                  {getStepIcon(3)}
                  {getStepText(3, "Installing dependencies")}
                </div>
                <div className="flex items-center gap-3">
                  {getStepIcon(4)}
                  {getStepText(4, "Starting development server")}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Persistent Single Terminal Instance (never unmounted between loading, preview, or error states) */}
      <div className="h-64 border-t p-2 shrink-0">
        <TerminalComponent
          ref={assignTerminalRef}
          playgroundId={playgroundId}
          sessionId={sessionId}
          isVisible={isVisible}
          webContainerInstance={instance}
          theme="dark"
          className="h-full"
        />
      </div>
    </div>
  );
};

export default WebContainerPreview;
