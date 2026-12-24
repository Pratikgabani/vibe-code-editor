"use client";

import React, { useEffect, useState, useRef, useCallback } from "react";
import type { TemplateFolder } from "@/modules/playground/lib/path-to-json";
import {
  CheckCircle,
  ExternalLink,
  Loader2,
  Monitor,
  PanelRightClose,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Smartphone,
  Tablet,
  XCircle,
} from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { Button } from "@/components/ui/button";
import { WebContainer } from "@webcontainer/api";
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
import { cn } from "@/lib/utils";

type PreviewViewport = "desktop" | "tablet" | "mobile";

const VIEWPORT_FRAME_CLASSES: Record<PreviewViewport, string> = {
  desktop: "w-full h-full",
  tablet: "w-[768px] max-w-full h-full shadow-sm border-x border-border",
  mobile: "w-[390px] max-w-full h-full shadow-sm border-x border-border",
};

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
  onHidePreview?: () => void;
  onTerminalOutput?: (data: string, sessionId: number) => void;
  isVisible?: boolean;
  forceResetup?: boolean;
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
  onHidePreview,
  onTerminalOutput,
  isVisible = true,
  forceResetup = false,
}) => {
  const [currentStep, setCurrentStep] = useState(0);
  const totalSteps = 4;
  const [setupError, setSetupError] = useState<string | null>(null);
  const [isSetupInProgress, setIsSetupInProgress] = useState(false);
  const [iframeRefreshKey, setIframeRefreshKey] = useState(0);
  const [viewport, setViewport] = useState<PreviewViewport>("desktop");

  const onTerminalOutputRef = useRef(onTerminalOutput);
  const startedSessionKeyRef = useRef<string>("");
  const activeProcessesRef = useRef<Set<TrackedProcess>>(new Set());
  const activeUnsubscribersRef = useRef<Set<() => void>>(new Set());
  const templateDataRef = useRef<TemplateFolder | null>(templateData);
  const onServerUrlChangeRef = useRef(onServerUrlChange);

  useEffect(() => {
    onTerminalOutputRef.current = onTerminalOutput;
  }, [onTerminalOutput]);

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
    async (
      mode: SetupMode,
      targetInstance: WebContainer,
      targetPlaygroundId: string,
      targetSessionId: number
    ) => {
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
          onTerminalOutputRef.current?.(data, msgSessionId);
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
  }, [
    instance,
    playgroundId,
    sessionId,
    playgroundLoading,
    templateData,
    forceResetup,
    startSetup,
  ]);

  // Clean up local process/listener references if preview unmounts or session switches
  useEffect(() => {
    return () => {
      stopOwnedResources();
    };
  }, [sessionId, stopOwnedResources]);

  void isVisible;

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

  const handleRefreshIframe = () => {
    if (!serverUrl) return;
    // Remounts only the iframe so the dev server process keeps running uninterrupted.
    setIframeRefreshKey((prev) => prev + 1);
  };

  const getStepIcon = (stepIndex: number) => {
    if (stepIndex < currentStep) {
      return <CheckCircle className="h-4 w-4 text-primary" />;
    }
    if (stepIndex === currentStep) {
      return <Loader2 className="h-4 w-4 animate-spin text-primary" />;
    }
    return <div className="h-4 w-4 rounded-full border-2 border-border" />;
  };

  const getStepText = (stepIndex: number, label: string) => {
    const isActive = stepIndex === currentStep;
    const isComplete = stepIndex < currentStep;

    return (
      <span
        className={cn(
          "text-xs font-medium",
          isComplete
            ? "text-foreground"
            : isActive
              ? "text-primary"
              : "text-muted-foreground"
        )}
      >
        {label}
      </span>
    );
  };

  const activeError = error || setupError;

  const statusMeta = activeError
    ? { label: "Error", dotClass: "bg-destructive", textClass: "text-destructive" }
    : serverUrl
      ? { label: "Live", dotClass: "bg-primary", textClass: "text-primary" }
      : isLoading || playgroundLoading
        ? { label: "Booting", dotClass: "bg-amber-500 animate-pulse", textClass: "text-muted-foreground" }
        : currentStep === 3
          ? { label: "Installing", dotClass: "bg-amber-500 animate-pulse", textClass: "text-muted-foreground" }
          : currentStep === 4 || isSetupInProgress
            ? { label: "Starting", dotClass: "bg-amber-500 animate-pulse", textClass: "text-muted-foreground" }
            : currentStep === 2
              ? { label: "Mounting", dotClass: "bg-amber-500 animate-pulse", textClass: "text-muted-foreground" }
              : { label: "Idle", dotClass: "bg-muted-foreground/50", textClass: "text-muted-foreground" };

  return (
    <div className="flex h-full w-full min-h-0 min-w-0 flex-col overflow-hidden bg-background">
      {/* Persistent Preview Toolbar (available in idle, booting, loading, live, and error states) */}
      <div className="flex h-10 shrink-0 min-w-0 items-center gap-2 border-b border-border bg-card px-2.5">
        <div
          className={cn(
            "flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium",
            statusMeta.textClass
          )}
        >
          <span className={cn("h-1.5 w-1.5 rounded-full", statusMeta.dotClass)} />
          <span>{statusMeta.label}</span>
        </div>

        <div className="flex min-w-0 flex-1 items-center rounded-md border border-border bg-background/80 px-2 py-1">
          <span
            className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground"
            title={serverUrl ?? undefined}
          >
            {serverUrl || (activeError ? "Preview unavailable" : "Waiting for dev server...")}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {/* CSS-only viewport toggles (never restart WebContainer or reload iframe) */}
          <div
            role="group"
            aria-label="Preview viewport size"
            className="hidden items-center rounded-md border border-border bg-background/70 p-0.5 sm:inline-flex"
          >
            <button
              type="button"
              onClick={() => setViewport("desktop")}
              aria-pressed={viewport === "desktop"}
              aria-label="Desktop preview width"
              title="Desktop (100%)"
              className={cn(
                "flex h-5.5 w-6 items-center justify-center rounded-sm transition-colors",
                viewport === "desktop"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Monitor className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => setViewport("tablet")}
              aria-pressed={viewport === "tablet"}
              aria-label="Tablet preview width"
              title="Tablet (768px)"
              className={cn(
                "flex h-5.5 w-6 items-center justify-center rounded-sm transition-colors",
                viewport === "tablet"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Tablet className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={() => setViewport("mobile")}
              aria-pressed={viewport === "mobile"}
              aria-label="Mobile preview width"
              title="Mobile (390px)"
              className={cn(
                "flex h-5.5 w-6 items-center justify-center rounded-sm transition-colors",
                viewport === "mobile"
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Smartphone className="h-3 w-3" />
            </button>
          </div>

          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="h-7 w-7 text-muted-foreground hover:text-foreground"
            onClick={handleRefreshIframe}
            disabled={!serverUrl}
            aria-label="Refresh preview"
            title="Refresh preview"
          >
            <RotateCw className="h-3.5 w-3.5" />
          </Button>

          {serverUrl ? (
            <Button
              nativeButton={false}
              size="icon-sm"
              variant="ghost"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              render={
                <a
                  href={serverUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Open preview in new tab"
                  title="Open preview in new tab"
                />
              }
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          ) : (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="h-7 w-7 text-muted-foreground"
              disabled
              aria-label="Open preview in new tab"
              title="Preview server is not running yet"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          )}

          {instance && !error && (
            <>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                onClick={handleRestartServer}
                disabled={isSetupInProgress}
                aria-label="Restart development server"
                title="Restart development server"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </Button>
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                onClick={handleReinstall}
                disabled={isSetupInProgress}
                aria-label="Clean reinstall dependencies"
                title="Clean reinstall dependencies and restart"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </Button>
            </>
          )}

          {onHidePreview && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="h-7 w-7 text-muted-foreground hover:text-foreground"
              onClick={onHidePreview}
              aria-label="Hide preview panel"
              title="Hide preview"
            >
              <PanelRightClose className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Top Preview / Bootstrap / Error Region */}
      <div className="flex flex-1 flex-col min-h-0 min-w-0 overflow-hidden">
        {activeError ? (
          <div className="flex flex-1 items-center justify-center overflow-auto p-4">
            <div className="w-full max-w-md space-y-4 rounded-lg border border-destructive/30 bg-destructive/5 p-5 text-destructive">
              <div className="flex items-center gap-2">
                <XCircle className="h-4 w-4 shrink-0" />
                <h3 className="text-sm font-semibold">WebContainer Runtime Error</h3>
              </div>
              <p className="text-xs leading-relaxed wrap-break-word">{activeError}</p>
              <div className="flex flex-wrap gap-2">
                {error && onRetryBoot && (
                  <Button size="sm" variant="destructive" onClick={handleRetryBoot}>
                    <RotateCcw className="mr-1 h-3.5 w-3.5" />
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
                      <RefreshCw className="mr-1 h-3.5 w-3.5" />
                      Restart Server
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={handleReinstall}
                      disabled={isSetupInProgress}
                    >
                      <RotateCcw className="mr-1 h-3.5 w-3.5" />
                      Reinstall Dependencies
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : serverUrl ? (
          <div className="flex flex-1 min-h-0 min-w-0 justify-center overflow-auto bg-muted/20">
            <div className={cn("min-h-0 min-w-0 flex-1 transition-[width] duration-150", viewport !== "desktop" && "flex-none", VIEWPORT_FRAME_CLASSES[viewport])}>
              <iframe
                key={iframeRefreshKey}
                src={serverUrl}
                className="block h-full w-full border-none bg-white"
                title="WebContainer Preview"
              />
            </div>
          </div>
        ) : isLoading || playgroundLoading ? (
          <div className="flex flex-1 items-center justify-center p-4">
            <div className="w-full max-w-sm space-y-3 rounded-lg border border-border bg-card p-6 text-center">
              <Loader2 className="mx-auto h-7 w-7 animate-spin text-primary" />
              <div className="space-y-1">
                <h3 className="text-sm font-medium text-foreground">
                  Initializing WebContainer
                </h3>
                <p className="text-xs text-muted-foreground">
                  Setting up the runtime environment for your project...
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center p-4">
            <div className="w-full max-w-sm rounded-lg border border-border bg-card p-5">
              <Progress
                value={(currentStep / totalSteps) * 100}
                className="mb-4 h-1.5"
              />
              <div className="space-y-3">
                <div className="flex items-center gap-2.5">
                  {getStepIcon(1)}
                  {getStepText(1, "Transforming template data")}
                </div>
                <div className="flex items-center gap-2.5">
                  {getStepIcon(2)}
                  {getStepText(2, "Mounting files")}
                </div>
                <div className="flex items-center gap-2.5">
                  {getStepIcon(3)}
                  {getStepText(3, "Installing dependencies")}
                </div>
                <div className="flex items-center gap-2.5">
                  {getStepIcon(4)}
                  {getStepText(4, "Starting development server")}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default WebContainerPreview;
