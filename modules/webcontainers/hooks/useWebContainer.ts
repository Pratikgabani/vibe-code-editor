import { useState, useEffect, useCallback, useRef, useId } from 'react';
import { WebContainer } from '@webcontainer/api';
import { TemplateFolder } from '@/modules/playground/lib/path-to-json';
import {
  webContainerManager,
  type TrackedProcess,
} from '@/modules/webcontainers/lib/webcontainer-manager';

interface UseWebContainerProps {
  playgroundId: string;
  templateData?: TemplateFolder | null;
}

interface UseWebContainerReturn {
  serverUrl: string | null;
  setServerUrl: (url: string | null) => void;
  sessionId: number;
  isLoading: boolean;
  isBooting: boolean;
  error: string | null;
  instance: WebContainer | null;
  writeFileSync: (path: string, content: string) => Promise<void>;
  retryBoot: () => Promise<void>;
  destroy: () => Promise<void>;
  isSessionActive: (targetSessionId: number) => boolean;
  trackProcess: (targetSessionId: number, proc: TrackedProcess) => void;
  untrackProcess: (targetSessionId: number, proc: TrackedProcess) => void;
}

export const useWebContainer = ({
  playgroundId,
}: UseWebContainerProps): UseWebContainerReturn => {
  const consumerId = useId();
  const [serverUrl, setServerUrl] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isBooting, setIsBooting] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [instance, setInstance] = useState<WebContainer | null>(null);

  const mountedRef = useRef(true);
  const activeSessionRef = useRef(0);

  const startBootForSession = useCallback(async (targetSessionId: number) => {
    try {
      setIsBooting(true);
      setIsLoading(true);
      setError(null);

      const booted = (await webContainerManager.boot()) as unknown as WebContainer;

      if (
        !mountedRef.current ||
        !webContainerManager.isSessionActive(targetSessionId) ||
        activeSessionRef.current !== targetSessionId
      ) {
        return;
      }

      setInstance(booted);
      setIsBooting(false);
      setIsLoading(false);
    } catch (err) {
      console.error('Failed to initialize WebContainer:', err);
      if (
        mountedRef.current &&
        webContainerManager.isSessionActive(targetSessionId) &&
        activeSessionRef.current === targetSessionId
      ) {
        setError(err instanceof Error ? err.message : 'Failed to initialize WebContainer');
        setIsBooting(false);
        setIsLoading(false);
      }
    }
  }, []);

  // Track consumer lifetime without destroying a shared runtime on unmount
  useEffect(() => {
    mountedRef.current = true;
    webContainerManager.acquireConsumer(consumerId);

    return () => {
      mountedRef.current = false;
      const activeSession = activeSessionRef.current;
      if (activeSession > 0) {
        webContainerManager.cleanupSessionResources(activeSession);
      }
      webContainerManager.releaseConsumer(consumerId);
    };
  }, [consumerId]);

  // Begin an isolated runtime session whenever playgroundId changes
  useEffect(() => {
    if (!playgroundId) return;

    const nextSessionId = webContainerManager.beginProjectSession(playgroundId);
    activeSessionRef.current = nextSessionId;

    let cancelled = false;
    Promise.resolve()
      .then(() => {
        if (cancelled || activeSessionRef.current !== nextSessionId) return;
        setSessionId(nextSessionId);
        setServerUrl(null);
        return startBootForSession(nextSessionId);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      webContainerManager.cleanupSessionResources(nextSessionId);
    };
  }, [playgroundId, startBootForSession]);

  const retryBoot = useCallback(async () => {
    await webContainerManager.teardownRuntime();
    if (!mountedRef.current || !playgroundId) return;
    const nextSessionId = webContainerManager.beginProjectSession(playgroundId);
    activeSessionRef.current = nextSessionId;
    setSessionId(nextSessionId);
    setServerUrl(null);
    setInstance(null);
    await startBootForSession(nextSessionId);
  }, [playgroundId, startBootForSession]);

  const writeFileSync = useCallback(
    async (path: string, content: string): Promise<void> => {
      const currentInstance = instance ?? (webContainerManager.getInstance() as unknown as WebContainer | null);
      if (!currentInstance) {
        throw new Error('WebContainer instance is not available');
      }

      try {
        const pathParts = path.split('/').filter(Boolean);
        const folderPath = pathParts.slice(0, -1).join('/');

        if (folderPath) {
          await currentInstance.fs.mkdir(folderPath, { recursive: true });
        }

        await currentInstance.fs.writeFile(path, content);
        webContainerManager.registerWorkspaceRootEntry(path);
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : 'Failed to write file';
        console.error(`Failed to write file at ${path}:`, err);
        throw new Error(`Failed to write file at ${path}: ${errorMessage}`);
      }
    },
    [instance]
  );

  const destroy = useCallback(async () => {
    await webContainerManager.teardownRuntime();
    if (mountedRef.current) {
      setInstance(null);
      setServerUrl(null);
    }
  }, []);

  return {
    serverUrl,
    setServerUrl,
    sessionId,
    isLoading,
    isBooting,
    error,
    instance,
    writeFileSync,
    retryBoot,
    destroy,
    isSessionActive: webContainerManager.isSessionActive,
    trackProcess: webContainerManager.trackProcess,
    untrackProcess: webContainerManager.untrackProcess,
  };
};
