import type { TemplateFolder } from "@/modules/playground/lib/path-to-json";
import { transformToWebContainerFormat } from "@/modules/webcontainers/hooks/transformer";
import type {
  TrackedProcess,
  WebContainerManager,
  WebContainerRuntimeLike,
} from "@/modules/webcontainers/lib/webcontainer-manager";

export type SetupMode = "full" | "restart-server" | "reinstall";

export interface PreviewLoadingState {
  transforming: boolean;
  mounting: boolean;
  installing: boolean;
  starting: boolean;
  ready: boolean;
}

export interface RunPreviewSetupParams {
  manager: WebContainerManager;
  instance: WebContainerRuntimeLike;
  playgroundId: string;
  sessionId: number;
  mode: SetupMode;
  activeProcesses: Set<TrackedProcess>;
  activeUnsubscribers: Set<() => void>;
  getLatestTemplateData: () => TemplateFolder | null;
  onReconcileAfterMount?: (latestTemplateData: TemplateFolder) => Promise<void>;
  onClearPendingContainerState?: () => void;
  onStepChange: (step: number, loadingState: Partial<PreviewLoadingState>) => void;
  onTerminalOutput: (data: string, sessionId: number) => void;
  onServerReady: (url: string, port: number) => void;
  onError: (message: string) => void;
}

function stopOwnedRunResources(
  manager: WebContainerManager,
  sessionId: number,
  activeProcesses: Set<TrackedProcess>,
  activeUnsubscribers: Set<() => void>
) {
  for (const unsub of activeUnsubscribers) {
    try {
      unsub();
    } catch {
      // ignore
    }
  }
  activeUnsubscribers.clear();

  for (const proc of activeProcesses) {
    try {
      proc.kill();
    } catch {
      // ignore
    }
    manager.untrackProcess(sessionId, proc);
  }
  activeProcesses.clear();
}

async function hasExistingNodeModules(instance: WebContainerRuntimeLike): Promise<boolean> {
  try {
    const entries = await instance.fs.readdir("");
    if (Array.isArray(entries)) {
      return entries.some((entry) =>
        typeof entry === "string"
          ? entry === "node_modules"
          : typeof entry === "object" &&
            entry !== null &&
            "name" in entry &&
            (entry as { name: unknown }).name === "node_modules"
      );
    }
  } catch {
    // ignore readdir failures
  }
  return false;
}

/**
 * Coordinates WebContainer mounting, dependency installation, and dev server startup
 * strictly under the given project session ID so stale events or concurrent restarts never collide.
 */
export async function executePreviewSetup(params: RunPreviewSetupParams): Promise<void> {
  const {
    manager,
    instance,
    playgroundId,
    sessionId,
    mode,
    activeProcesses,
    activeUnsubscribers,
    getLatestTemplateData,
    onReconcileAfterMount,
    onClearPendingContainerState,
    onStepChange,
    onTerminalOutput,
    onServerReady,
    onError,
  } = params;

  const isStale = () => !manager.isSessionActive(sessionId);

  // Terminate any server/install processes & listeners from an earlier run in this view
  stopOwnedRunResources(manager, sessionId, activeProcesses, activeUnsubscribers);

  let runAbortedIntentionally = false;
  let serverReadyEmitted = false;

  const abortIfStale = () => {
    if (isStale()) {
      runAbortedIntentionally = true;
      stopOwnedRunResources(manager, sessionId, activeProcesses, activeUnsubscribers);
      return true;
    }
    return false;
  };

  try {
    if (mode === "full" || mode === "reinstall") {
      onStepChange(1, { transforming: true, ready: false });
      onTerminalOutput("🔄 Transforming template data...\r\n", sessionId);

      const snapshotAtStart = getLatestTemplateData();
      if (!snapshotAtStart) {
        throw new Error("Project files are not loaded yet");
      }

      const files = transformToWebContainerFormat(snapshotAtStart);
      if (abortIfStale()) return;

      onStepChange(2, { transforming: false, mounting: true });
      onTerminalOutput("📁 Mounting files to WebContainer...\r\n", sessionId);

      const { reusedNodeModules } = await manager.prepareWorkspaceAndMount(instance, {
        playgroundId,
        sessionId,
        tree: files,
        cleanDependencies: mode === "reinstall",
      });

      if (abortIfStale()) return;

      // Reconcile any authoritative file edits/deletes made while mounting was in progress
      const latestAfterMount = getLatestTemplateData();
      if (
        latestAfterMount &&
        JSON.stringify(latestAfterMount) !== JSON.stringify(snapshotAtStart) &&
        onReconcileAfterMount
      ) {
        onTerminalOutput("🔄 Syncing edits made during boot...\r\n", sessionId);
        await onReconcileAfterMount(latestAfterMount);
        if (abortIfStale()) return;
      } else {
        onClearPendingContainerState?.();
      }

      onTerminalOutput("✅ Files mounted successfully\r\n", sessionId);
      onStepChange(3, { mounting: false, installing: true });

      const nodeModulesPresent = reusedNodeModules
        ? await hasExistingNodeModules(instance)
        : false;

      if (!nodeModulesPresent || mode === "reinstall") {
        onTerminalOutput("📦 Installing dependencies...\r\n", sessionId);

        const installProcess = await instance.spawn("npm", ["install"]);
        activeProcesses.add(installProcess);
        manager.trackProcess(sessionId, installProcess);

        if (abortIfStale()) return;

        const installOutputDone = installProcess.output
          ? installProcess.output
              .pipeTo(
                new WritableStream({
                  write(data) {
                    if (!isStale()) {
                      onTerminalOutput(data, sessionId);
                    }
                  },
                })
              )
              .catch(() => {})
          : Promise.resolve();

        const installExitCode = installProcess.exit ? await installProcess.exit : 0;
        await installOutputDone;

        activeProcesses.delete(installProcess);
        manager.untrackProcess(sessionId, installProcess);

        if (abortIfStale()) return;

        if (installExitCode !== 0) {
          throw new Error(`Failed to install dependencies. Exit code: ${installExitCode}`);
        }

        onTerminalOutput("✅ Dependencies installed successfully\r\n", sessionId);
      } else {
        onTerminalOutput("📦 Using existing workspace dependencies...\r\n", sessionId);
      }
    }

    if (abortIfStale()) return;

    onStepChange(4, { mounting: false, installing: false, starting: true, ready: false });
    onTerminalOutput("🚀 Starting development server...\r\n", sessionId);

    const unsubReady = manager.subscribeSessionEvent(
      instance,
      sessionId,
      "server-ready",
      (...args) => {
        const port = typeof args[0] === "number" ? args[0] : 0;
        const url = typeof args[1] === "string" ? args[1] : "";
        if (!url || isStale()) return;
        serverReadyEmitted = true;
        onTerminalOutput(`🌐 Server ready at ${url}\r\n`, sessionId);
        onStepChange(4, { starting: false, ready: true });
        onServerReady(url, port);
      }
    );
    activeUnsubscribers.add(unsubReady);

    const unsubRuntimeError = manager.subscribeSessionEvent(
      instance,
      sessionId,
      "error",
      (...args) => {
        if (isStale()) return;
        const payload = args[0] as { message?: string } | undefined;
        const msg = payload?.message || "WebContainer runtime encountered an error";
        onTerminalOutput(`❌ Runtime error: ${msg}\r\n`, sessionId);
        onError(msg);
      }
    );
    activeUnsubscribers.add(unsubRuntimeError);

    const startProcess = await instance.spawn("npm", ["run", "dev"]);
    activeProcesses.add(startProcess);
    manager.trackProcess(sessionId, startProcess);

    if (abortIfStale()) return;

    if (startProcess.output) {
      void startProcess.output
        .pipeTo(
          new WritableStream({
            write(data) {
              if (!isStale()) {
                onTerminalOutput(data, sessionId);
              }
            },
          })
        )
        .catch(() => {});
    }

    if (startProcess.exit) {
      void startProcess.exit
        .then((exitCode) => {
          const wasTrackedForThisRun = activeProcesses.has(startProcess);
          activeProcesses.delete(startProcess);
          manager.untrackProcess(sessionId, startProcess);

          // Ignore exits triggered by intentional stop, restart, or project switch
          if (!wasTrackedForThisRun || runAbortedIntentionally || isStale()) {
            return;
          }

          if (exitCode !== 0 || !serverReadyEmitted) {
            const crashMsg = `Development server stopped unexpectedly (exit code ${exitCode})`;
            onTerminalOutput(`❌ ${crashMsg}\r\n`, sessionId);
            onStepChange(4, { starting: false, ready: false });
            onError(crashMsg);
          }
        })
        .catch((err) => {
          if (!runAbortedIntentionally && !isStale()) {
            const msg = err instanceof Error ? err.message : String(err);
            onError(msg);
          }
        });
    }
  } catch (err) {
    if (runAbortedIntentionally || isStale()) {
      return;
    }
    const errorMessage = err instanceof Error ? err.message : String(err);
    onTerminalOutput(`❌ Error: ${errorMessage}\r\n`, sessionId);
    onStepChange(0, {
      transforming: false,
      mounting: false,
      installing: false,
      starting: false,
      ready: false,
    });
    onError(errorMessage);
  }
}
