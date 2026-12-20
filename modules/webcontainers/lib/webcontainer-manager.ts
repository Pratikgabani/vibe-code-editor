import type { FileSystemTree } from "@webcontainer/api";

export interface TrackedProcess {
  kill: () => void;
  exit?: Promise<number>;
}

export interface WebContainerRuntimeLike {
  fs: {
    readdir: (path: string, opts?: unknown) => Promise<unknown>;
    rm: (path: string, options?: { recursive?: boolean; force?: boolean }) => Promise<void>;
    mkdir: (path: string, options: { recursive: true }) => Promise<unknown>;
    writeFile: (path: string, data: string | Uint8Array) => Promise<void>;
    readFile?: (path: string, encoding: string) => Promise<string>;
  };
  mount: (tree: FileSystemTree) => Promise<void>;
  spawn: (cmd: string, args: string[], options?: unknown) => Promise<TrackedProcess & { output?: ReadableStream<string> }>;
  on: (event: string, listener: (...args: unknown[]) => void) => () => void;
  teardown: () => void;
}

export interface WebContainerBootAdapter {
  boot: () => Promise<WebContainerRuntimeLike>;
  isBrowserSupported?: () => { supported: boolean; reason?: string };
}

export interface PrepareWorkspaceOptions {
  playgroundId: string;
  sessionId: number;
  tree: FileSystemTree;
  cleanDependencies?: boolean;
}

const defaultAdapter: WebContainerBootAdapter = {
  boot: async () => {
    const { WebContainer } = await import("@webcontainer/api");
    return (await WebContainer.boot()) as unknown as WebContainerRuntimeLike;
  },
  isBrowserSupported: () => {
    if (typeof window === "undefined") {
      return { supported: false, reason: "WebContainer requires a browser environment" };
    }
    if (typeof globalThis.crossOriginIsolated === "boolean" && !globalThis.crossOriginIsolated) {
      return {
        supported: false,
        reason:
          "Browser Cross-Origin Isolation (COOP/COEP headers) is disabled, so WebContainers cannot start.",
      };
    }
    return { supported: true };
  },
};

export function createWebContainerManager(adapter: WebContainerBootAdapter = defaultAdapter) {
  let activeInstance: WebContainerRuntimeLike | null = null;
  let bootPromise: Promise<WebContainerRuntimeLike> | null = null;
  let teardownPromise: Promise<void> | null = null;

  const consumers = new Set<string>();
  let currentSessionId = 0;
  let activePlaygroundId: string | null = null;
  let lastMountedPlaygroundId: string | null = null;

  const sessionProcesses = new Map<number, Set<TrackedProcess>>();
  const sessionUnsubscribers = new Map<number, Set<() => void>>();
  const workspaceOwnedRootEntries = new Set<string>();

  const getOrCreateSet = <K, V>(map: Map<K, Set<V>>, key: K): Set<V> => {
    let set = map.get(key);
    if (!set) {
      set = new Set<V>();
      map.set(key, set);
    }
    return set;
  };

  const cleanupSessionResources = (sessionId: number) => {
    const procs = sessionProcesses.get(sessionId);
    if (procs) {
      for (const proc of procs) {
        try {
          proc.kill();
        } catch {
          // Process may have already exited
        }
      }
      procs.clear();
      sessionProcesses.delete(sessionId);
    }

    const unsubs = sessionUnsubscribers.get(sessionId);
    if (unsubs) {
      for (const unsub of unsubs) {
        try {
          unsub();
        } catch {
          // Listener may already be detached
        }
      }
      unsubs.clear();
      sessionUnsubscribers.delete(sessionId);
    }
  };

  const beginProjectSession = (playgroundId: string): number => {
    const previousSessionId = currentSessionId;
    if (previousSessionId > 0) {
      cleanupSessionResources(previousSessionId);
    }
    currentSessionId += 1;
    activePlaygroundId = playgroundId;
    return currentSessionId;
  };

  const acquireConsumer = (consumerId: string): number => {
    consumers.add(consumerId);
    return consumers.size;
  };

  const releaseConsumer = (consumerId: string): number => {
    consumers.delete(consumerId);
    return consumers.size;
  };

  const getConsumerCount = () => consumers.size;

  const boot = async (): Promise<WebContainerRuntimeLike> => {
    if (teardownPromise) {
      await teardownPromise;
    }

    if (activeInstance) {
      return activeInstance;
    }

    if (bootPromise) {
      return bootPromise;
    }

    const support = adapter.isBrowserSupported?.() ?? { supported: true };
    if (!support.supported) {
      throw new Error(support.reason || "WebContainer runtime is unavailable in this environment");
    }

    bootPromise = adapter
      .boot()
      .then((instance) => {
        activeInstance = instance;
        bootPromise = null;
        return instance;
      })
      .catch((error) => {
        bootPromise = null;
        throw error;
      });

    return bootPromise;
  };

  const teardownRuntime = async (): Promise<void> => {
    if (teardownPromise) {
      return teardownPromise;
    }

    teardownPromise = (async () => {
      if (currentSessionId > 0) {
        cleanupSessionResources(currentSessionId);
      }

      if (bootPromise) {
        try {
          await bootPromise;
        } catch {
          // Failed boot leaves no instance
        }
      }

      if (activeInstance) {
        try {
          activeInstance.teardown();
        } catch {
          // Ignore already torn-down errors
        }
        activeInstance = null;
      }

      bootPromise = null;
      activePlaygroundId = null;
      lastMountedPlaygroundId = null;
      workspaceOwnedRootEntries.clear();
      currentSessionId += 1;
    })().finally(() => {
      teardownPromise = null;
    });

    return teardownPromise;
  };

  const trackProcess = (sessionId: number, proc: TrackedProcess) => {
    if (sessionId !== currentSessionId) {
      // Stale session trying to register a process; terminate it immediately
      try {
        proc.kill();
      } catch {
        // ignore
      }
      return;
    }

    const set = getOrCreateSet(sessionProcesses, sessionId);
    set.add(proc);

    if (proc.exit) {
      void proc.exit
        .catch(() => -1)
        .finally(() => {
          set.delete(proc);
        });
    }
  };

  const untrackProcess = (sessionId: number, proc: TrackedProcess) => {
    sessionProcesses.get(sessionId)?.delete(proc);
  };

  const subscribeSessionEvent = (
    instance: WebContainerRuntimeLike,
    sessionId: number,
    event: string,
    listener: (...args: unknown[]) => void
  ): (() => void) => {
    if (sessionId !== currentSessionId) {
      return () => {};
    }

    const guardedListener = (...args: unknown[]) => {
      if (sessionId !== currentSessionId) return;
      listener(...args);
    };

    const unsub = instance.on(event, guardedListener);
    const set = getOrCreateSet(sessionUnsubscribers, sessionId);
    set.add(unsub);

    return () => {
      set.delete(unsub);
      try {
        unsub();
      } catch {
        // ignore
      }
    };
  };

  const registerWorkspaceRootEntry = (relativePath: string) => {
    const firstSegment = relativePath.replace(/^\/+/, "").split("/").find(Boolean);
    if (firstSegment) {
      workspaceOwnedRootEntries.add(firstSegment);
    }
  };

  /**
   * Prepares WebContainer filesystem for the target project session without blindly deleting
   * non-workspace runtime entries. Clears previous workspace-owned files (and clears node_modules +
   * package-lock.json only on cross-project switch or explicit clean reinstall), then mounts tree.
   */
  const prepareWorkspaceAndMount = async (
    instance: WebContainerRuntimeLike,
    options: PrepareWorkspaceOptions
  ): Promise<{ reusedNodeModules: boolean }> => {
    const { playgroundId, sessionId, tree, cleanDependencies = false } = options;
    if (sessionId !== currentSessionId) {
      throw new Error("Stale project session cancelled before mount");
    }

    const isCrossProjectSwitch =
      lastMountedPlaygroundId !== null && lastMountedPlaygroundId !== playgroundId;
    const shouldClearDependencies = isCrossProjectSwitch || cleanDependencies;

    const entriesToRemove = new Set<string>(workspaceOwnedRootEntries);
    if (shouldClearDependencies) {
      entriesToRemove.add("node_modules");
      entriesToRemove.add("package-lock.json");
    }

    for (const entry of entriesToRemove) {
      if (sessionId !== currentSessionId) {
        throw new Error("Stale project session cancelled during workspace cleanup");
      }
      await instance.fs.rm(entry, { recursive: true, force: true });
    }

    if (shouldClearDependencies) {
      workspaceOwnedRootEntries.clear();
    }

    if (sessionId !== currentSessionId) {
      throw new Error("Stale project session cancelled before mount");
    }

    await instance.mount(tree);

    for (const rootKey of Object.keys(tree)) {
      workspaceOwnedRootEntries.add(rootKey);
    }
    lastMountedPlaygroundId = playgroundId;

    return { reusedNodeModules: !shouldClearDependencies };
  };

  return {
    acquireConsumer,
    releaseConsumer,
    getConsumerCount,
    boot,
    teardownRuntime,
    beginProjectSession,
    cleanupSessionResources,
    isSessionActive: (sessionId: number) => sessionId > 0 && sessionId === currentSessionId,
    getCurrentSessionId: () => currentSessionId,
    getActivePlaygroundId: () => activePlaygroundId,
    getLastMountedPlaygroundId: () => lastMountedPlaygroundId,
    getInstance: () => activeInstance,
    trackProcess,
    untrackProcess,
    subscribeSessionEvent,
    registerWorkspaceRootEntry,
    getWorkspaceOwnedRootEntries: () => Array.from(workspaceOwnedRootEntries),
    prepareWorkspaceAndMount,
  };
}

export type WebContainerManager = ReturnType<typeof createWebContainerManager>;

export const webContainerManager = createWebContainerManager();
