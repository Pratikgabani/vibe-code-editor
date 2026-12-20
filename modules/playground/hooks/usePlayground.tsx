import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from '@/components/ui/toast';
import { getPlaygroundById, SaveUpdatedCode } from '@/modules/playground/actions/index';
import type { TemplateFolder } from '@/modules/playground/lib/path-to-json';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

interface PlaygroundData {
  id?: string;
  title?: string;
  name?: string;
  templateFile?: Array<{ content: unknown }>;
  [key: string]: unknown;
}

export interface SaveTemplateOptions {
  silentSuccessToast?: boolean;
  silentErrorToast?: boolean;
}

interface UsePlaygroundReturn {
  playgroundData: PlaygroundData | null;
  templateData: TemplateFolder | null;
  isLoading: boolean;
  error: string | null;
  isSaving: boolean;
  saveStatus: SaveStatus;
  saveError: string | null;
  loadPlayground: () => Promise<void>;
  saveTemplateData: (data: TemplateFolder, options?: SaveTemplateOptions) => Promise<void>;
}

interface LoadedPlaygroundState {
  id: string;
  playgroundData: PlaygroundData | null;
  templateData: TemplateFolder | null;
  isLoading: boolean;
  error: string | null;
}

interface SaveStatusState {
  id: string;
  isSaving: boolean;
  saveStatus: SaveStatus;
  saveError: string | null;
}

function isTemplateFolder(value: unknown): value is TemplateFolder {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.folderName === 'string' && Array.isArray(candidate.items);
}

export function parseSavedTemplateContent(rawContent: unknown): TemplateFolder | null {
  if (rawContent === null || rawContent === undefined) {
    return null;
  }

  if (typeof rawContent === 'string') {
    const trimmed = rawContent.trim();
    if (!trimmed) return null;
    const parsed = JSON.parse(trimmed) as unknown;
    return isTemplateFolder(parsed) ? parsed : null;
  }

  if (isTemplateFolder(rawContent)) {
    return rawContent;
  }

  return null;
}

export const usePlayground = (id: string): UsePlaygroundReturn => {
  const [loadedState, setLoadedState] = useState<LoadedPlaygroundState>({
    id: '',
    playgroundData: null,
    templateData: null,
    isLoading: Boolean(id),
    error: null,
  });
  const [saveState, setSaveState] = useState<SaveStatusState>({
    id: '',
    isSaving: false,
    saveStatus: 'idle',
    saveError: null,
  });

  const activeIdRef = useRef(id);
  const loadRequestIdRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingSavesRef = useRef(0);

  useEffect(() => {
    activeIdRef.current = id;
    pendingSavesRef.current = 0;
  }, [id]);

  const loadPlayground = useCallback(async () => {
    const targetId = id;
    if (!targetId) {
      setLoadedState({
        id: '',
        playgroundData: null,
        templateData: null,
        isLoading: false,
        error: null,
      });
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;
    const requestId = ++loadRequestIdRef.current;

    try {
      setLoadedState({
        id: targetId,
        playgroundData: null,
        templateData: null,
        isLoading: true,
        error: null,
      });

      const data = await getPlaygroundById(targetId);
      if (loadRequestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      const nextPlaygroundData = (data as unknown as PlaygroundData) ?? null;
      const rawContent = data?.templateFile?.[0]?.content;
      const parsedContent = parseSavedTemplateContent(rawContent);

      if (parsedContent) {
        setLoadedState({
          id: targetId,
          playgroundData: nextPlaygroundData,
          templateData: parsedContent,
          isLoading: false,
          error: null,
        });
        toast.add({
          title: 'Template loaded from saved content',
          type: 'success',
        });
        return;
      }

      // Load template from API if not in saved content
      const res = await fetch(`/api/template/${targetId}`, { signal: controller.signal });
      if (loadRequestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }
      if (!res.ok) throw new Error(`Failed to load template: ${res.status}`);

      const templateRes = await res.json();
      if (loadRequestIdRef.current !== requestId || controller.signal.aborted) {
        return;
      }

      const nextTemplateData: TemplateFolder =
        templateRes.templateJson && Array.isArray(templateRes.templateJson)
          ? {
              folderName: 'Root',
              items: templateRes.templateJson,
            }
          : templateRes.templateJson || {
              folderName: 'Root',
              items: [],
            };

      setLoadedState({
        id: targetId,
        playgroundData: nextPlaygroundData,
        templateData: nextTemplateData,
        isLoading: false,
        error: null,
      });

      toast.add({
        title: 'Template loaded successfully',
        type: 'success',
      });
    } catch (err) {
      if (
        (err instanceof Error && err.name === 'AbortError') ||
        loadRequestIdRef.current !== requestId
      ) {
        return;
      }
      console.error('Error loading playground:', err);
      setLoadedState({
        id: targetId,
        playgroundData: null,
        templateData: null,
        isLoading: false,
        error: 'Failed to load playground data',
      });
      toast.add({
        title: 'Error loading playground',
        type: 'error',
      });
    }
  }, [id]);

  const saveTemplateData = useCallback(
    async (data: TemplateFolder, options?: SaveTemplateOptions) => {
      const targetId = id;
      if (!targetId) {
        throw new Error('Playground ID is required');
      }

      const executeSave = async () => {
        if (activeIdRef.current !== targetId) {
          throw new Error('Playground changed before save could execute');
        }

        pendingSavesRef.current += 1;
        setSaveState({
          id: targetId,
          isSaving: true,
          saveStatus: 'saving',
          saveError: null,
        });

        try {
          await SaveUpdatedCode(targetId, data);

          if (activeIdRef.current !== targetId) {
            return;
          }

          setLoadedState((prev) =>
            prev.id === targetId ? { ...prev, templateData: data } : prev
          );
          setSaveState({
            id: targetId,
            isSaving: pendingSavesRef.current > 1,
            saveStatus: 'saved',
            saveError: null,
          });

          if (!options?.silentSuccessToast) {
            toast.add({
              title: 'Changes saved successfully',
              type: 'success',
            });
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Error saving changes';
          if (activeIdRef.current === targetId) {
            setSaveState({
              id: targetId,
              isSaving: pendingSavesRef.current > 1,
              saveStatus: 'error',
              saveError: message,
            });

            if (!options?.silentErrorToast) {
              toast.add({
                title: 'Error saving changes',
                type: 'error',
              });
            }
          }
          console.error('Error saving template data:', err);
          throw err;
        } finally {
          pendingSavesRef.current = Math.max(0, pendingSavesRef.current - 1);
          if (activeIdRef.current === targetId && pendingSavesRef.current === 0) {
            setSaveState((prev) =>
              prev.id === targetId ? { ...prev, isSaving: false } : prev
            );
          }
        }
      };

      const queuedSave = saveQueueRef.current.then(executeSave, executeSave);
      saveQueueRef.current = queuedSave.catch(() => {});
      return queuedSave;
    },
    [id]
  );

  useEffect(() => {
    const controller = abortControllerRef.current;
    let active = true;
    Promise.resolve()
      .then(() => {
        if (active) {
          return loadPlayground();
        }
      })
      .catch(() => {});

    return () => {
      active = false;
      controller?.abort();
      abortControllerRef.current?.abort();
    };
  }, [loadPlayground]);

  const isSameProject = loadedState.id === id;
  const isSameSaveProject = saveState.id === id;

  return {
    playgroundData: isSameProject ? loadedState.playgroundData : null,
    templateData: isSameProject ? loadedState.templateData : null,
    isLoading: Boolean(id) && (!isSameProject || loadedState.isLoading),
    error: isSameProject ? loadedState.error : null,
    isSaving: isSameSaveProject ? saveState.isSaving : false,
    saveStatus: isSameSaveProject ? saveState.saveStatus : 'idle',
    saveError: isSameSaveProject ? saveState.saveError : null,
    loadPlayground,
    saveTemplateData,
  };
};
