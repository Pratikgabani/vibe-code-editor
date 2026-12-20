import { create } from "zustand";

import { toast } from "@/components/ui/toast";
import { TemplateFile, TemplateFolder } from "@/modules/playground/lib/path-to-json";
import { generateFileId } from "@/modules/playground/lib/index";
import { webContainerManager } from "@/modules/webcontainers/lib/webcontainer-manager";
import {
  assertSafeSegment,
  buildCanonicalFilePath,
  formatFileName,
  getFolderByPath,
  hasSiblingNameConflict,
  isPathWithinFolder,
  joinProjectPath,
  parseProjectPathSegments,
  rewritePathPrefix,
  validateFileNameParts,
} from "@/modules/playground/lib/path-utils";

export interface OpenFile extends TemplateFile {
  id: string;
  hasUnsavedChanges: boolean;
  content: string;
  originalContent: string;
}

export interface WebContainerInstanceLike {
  fs?: {
    writeFile?: (path: string, data: string | Uint8Array) => Promise<void>;
    mkdir?: (path: string, opts: { recursive: true }) => Promise<unknown>;
    rm?: (path: string, opts?: { recursive?: boolean; force?: boolean }) => Promise<void>;
    rename?: (oldPath: string, newPath: string) => Promise<void>;
  };
}

interface ExplorerSnapshot {
  playgroundId: string;
  templateData: TemplateFolder | null;
  openFiles: OpenFile[];
  activeFileId: string | null;
  editorContent: string;
}

interface FileExplorerState {
  playgroundId: string;
  templateData: TemplateFolder | null;
  openFiles: OpenFile[];
  activeFileId: string | null;
  editorContent: string;
  containerSyncError: string | null;
  pendingContainerRemovals: string[];

  // Actions
  setPlaygroundId: (id: string) => void;
  setTemplateData: (data: TemplateFolder | null) => void;
  setEditorContent: (content: string) => void;
  setOpenFiles: (files: OpenFile[]) => void;
  setActiveFileId: (fileId: string | null) => void;
  resetExplorer: (playgroundId?: string) => void;
  initializeWorkspace: (playgroundId: string, data: TemplateFolder | null) => void;
  markFilesSaved: (
    playgroundId: string,
    savedFiles: Array<{ id: string; content: string }>,
    updatedTemplateData: TemplateFolder
  ) => void;
  recordContainerSyncFailure: (
    playgroundId: string,
    message: string,
    stalePathsToRemove?: string[]
  ) => void;
  clearContainerSyncError: (playgroundId?: string) => void;
  reconcileContainer: (
    instance: WebContainerInstanceLike | null,
    expectedPlaygroundId?: string
  ) => Promise<boolean>;
  openFile: (file: TemplateFile, explicitFilePath?: string) => void;
  closeFile: (fileId: string) => void;
  closeAllFiles: () => void;
  handleAddFile: (
    newFile: TemplateFile,
    parentPath: string,
    writeFileSync: ((filePath: string, content: string) => Promise<void>) | undefined,
    instance: WebContainerInstanceLike | null,
    saveTemplateData: (data: TemplateFolder) => Promise<void>
  ) => Promise<void>;
  handleAddFolder: (
    newFolder: TemplateFolder,
    parentPath: string,
    instance: WebContainerInstanceLike | null,
    saveTemplateData: (data: TemplateFolder) => Promise<void>
  ) => Promise<void>;
  handleDeleteFile: (
    file: TemplateFile,
    parentPath: string,
    saveTemplateData: (data: TemplateFolder) => Promise<void>,
    instance?: WebContainerInstanceLike | null
  ) => Promise<void>;
  handleDeleteFolder: (
    folder: TemplateFolder,
    parentPath: string,
    saveTemplateData: (data: TemplateFolder) => Promise<void>,
    instance?: WebContainerInstanceLike | null
  ) => Promise<void>;
  handleRenameFile: (
    file: TemplateFile,
    newFilename: string,
    newExtension: string,
    parentPath: string,
    saveTemplateData: (data: TemplateFolder) => Promise<void>,
    instance?: WebContainerInstanceLike | null
  ) => Promise<void>;
  handleRenameFolder: (
    folder: TemplateFolder,
    newFolderName: string,
    parentPath: string,
    saveTemplateData: (data: TemplateFolder) => Promise<void>,
    instance?: WebContainerInstanceLike | null
  ) => Promise<void>;
  updateFileContent: (fileId: string, content: string) => void;
}

const notifySuccess = (message: string) => {
  toast.add({
    title: message,
    type: "success",
  });
};

const notifyError = (message: string) => {
  toast.add({
    title: message,
    type: "error",
  });
};

const captureSnapshot = (state: FileExplorerState): ExplorerSnapshot => ({
  playgroundId: state.playgroundId,
  templateData: state.templateData
    ? (JSON.parse(JSON.stringify(state.templateData)) as TemplateFolder)
    : null,
  openFiles: state.openFiles.map((f) => ({ ...f })),
  activeFileId: state.activeFileId,
  editorContent: state.editorContent,
});

const restoreSnapshotIfSamePlayground = (
  get: () => FileExplorerState,
  set: (partial: Partial<FileExplorerState>) => void,
  snapshot: ExplorerSnapshot
) => {
  if (get().playgroundId !== snapshot.playgroundId) return;
  set({
    templateData: snapshot.templateData,
    openFiles: snapshot.openFiles,
    activeFileId: snapshot.activeFileId,
    editorContent: snapshot.editorContent,
  });
};

async function writeFolderTreeToContainer(
  folder: TemplateFolder,
  fs: NonNullable<WebContainerInstanceLike["fs"]>,
  parentPath = ""
) {
  if (parentPath && fs.mkdir) {
    await fs.mkdir(parentPath, { recursive: true });
  }

  for (const item of folder.items) {
    if ("folderName" in item) {
      const childFolderPath = joinProjectPath(parentPath, item.folderName);
      await writeFolderTreeToContainer(item, fs, childFolderPath);
    } else {
      const filePath = buildCanonicalFilePath(
        parentPath,
        item.filename,
        item.fileExtension
      );
      if (fs.writeFile) {
        await fs.writeFile(filePath, item.content || "");
        webContainerManager.registerWorkspaceRootEntry(filePath);
      }
    }
  }
}

export const useFileExplorer = create<FileExplorerState>((set, get) => ({
  templateData: null,
  playgroundId: "",
  openFiles: [] satisfies OpenFile[],
  activeFileId: null,
  editorContent: "",
  containerSyncError: null,
  pendingContainerRemovals: [],

  setTemplateData: (data) => set({ templateData: data }),
  setPlaygroundId(id) {
    if (get().playgroundId === id) return;
    set({
      playgroundId: id,
      templateData: null,
      openFiles: [],
      activeFileId: null,
      editorContent: "",
      containerSyncError: null,
      pendingContainerRemovals: [],
    });
  },
  resetExplorer: (playgroundId = "") => {
    set({
      playgroundId,
      templateData: null,
      openFiles: [],
      activeFileId: null,
      editorContent: "",
      containerSyncError: null,
      pendingContainerRemovals: [],
    });
  },
  initializeWorkspace: (playgroundId, data) => {
    const current = get();
    if (current.playgroundId !== playgroundId) {
      set({
        playgroundId,
        templateData: data,
        openFiles: [],
        activeFileId: null,
        editorContent: "",
        containerSyncError: null,
        pendingContainerRemovals: [],
      });
      return;
    }

    if (current.templateData === null && data !== null) {
      set({ templateData: data });
    }
  },
  markFilesSaved: (playgroundId, savedFiles, updatedTemplateData) => {
    if (get().playgroundId !== playgroundId) return;
    const savedMap = new Map(savedFiles.map((item) => [item.id, item.content]));

    set((state) => ({
      templateData: updatedTemplateData,
      openFiles: state.openFiles.map((file) => {
        if (!savedMap.has(file.id)) {
          return file;
        }
        const savedSnapshotContent = savedMap.get(file.id)!;
        return {
          ...file,
          originalContent: savedSnapshotContent,
          hasUnsavedChanges: file.content !== savedSnapshotContent,
        };
      }),
    }));
  },
  recordContainerSyncFailure: (playgroundId, message, stalePathsToRemove = []) => {
    if (get().playgroundId !== playgroundId) return;
    set((state) => ({
      containerSyncError: message,
      pendingContainerRemovals: Array.from(
        new Set([...state.pendingContainerRemovals, ...stalePathsToRemove])
      ),
    }));
  },
  clearContainerSyncError: (playgroundId) => {
    if (playgroundId && get().playgroundId !== playgroundId) return;
    set({ containerSyncError: null, pendingContainerRemovals: [] });
  },
  reconcileContainer: async (instance, expectedPlaygroundId) => {
    const state = get();
    const targetPlaygroundId = expectedPlaygroundId ?? state.playgroundId;
    if (!targetPlaygroundId || state.playgroundId !== targetPlaygroundId) {
      return false;
    }
    if (!state.templateData || !instance?.fs) {
      notifyError("WebContainer is not ready to synchronize");
      return false;
    }

    try {
      for (const stalePath of state.pendingContainerRemovals) {
        if (instance.fs.rm) {
          await instance.fs.rm(stalePath, { recursive: true, force: true });
        }
      }

      await writeFolderTreeToContainer(state.templateData, instance.fs);

      if (get().playgroundId !== targetPlaygroundId) {
        return false;
      }

      set({ containerSyncError: null, pendingContainerRemovals: [] });
      notifySuccess("WebContainer synchronized with saved workspace");
      return true;
    } catch (error) {
      console.error("Error reconciling WebContainer filesystem:", error);
      const msg = "WebContainer sync retry failed. Persisted files remain safe.";
      if (get().playgroundId === targetPlaygroundId) {
        set({ containerSyncError: msg });
        notifyError(msg);
      }
      return false;
    }
  },
  setEditorContent: (content) => set({ editorContent: content }),
  setOpenFiles: (files) => set({ openFiles: files }),
  setActiveFileId: (fileId) => {
    const file = fileId
      ? get().openFiles.find((f) => f.id === fileId)
      : undefined;
    set({
      activeFileId: fileId,
      editorContent: file ? file.content : "",
    });
  },

  openFile: (file, explicitFilePath) => {
    const { templateData, openFiles } = get();
    if (!templateData) return;

    let fileId: string;
    try {
      fileId = explicitFilePath
        ? parseProjectPathSegments(explicitFilePath, { allowEmpty: false }).join("/")
        : generateFileId(file, templateData);
    } catch (error) {
      console.error("Invalid file path on open:", error);
      notifyError("Invalid file path");
      return;
    }

    const existingFile = openFiles.find((f) => f.id === fileId);
    if (existingFile) {
      set({ activeFileId: fileId, editorContent: existingFile.content });
      return;
    }

    const newOpenFile: OpenFile = {
      ...file,
      id: fileId,
      hasUnsavedChanges: false,
      content: file.content || "",
      originalContent: file.content || "",
    };

    set((state) => ({
      openFiles: [...state.openFiles, newOpenFile],
      activeFileId: fileId,
      editorContent: file.content || "",
    }));
  },

  closeFile: (fileId) => {
    const { openFiles, activeFileId } = get();
    const newFiles = openFiles.filter((f) => f.id !== fileId);

    let newActiveFileId = activeFileId;
    let newEditorContent = get().editorContent;

    if (activeFileId === fileId) {
      if (newFiles.length > 0) {
        const lastFile = newFiles[newFiles.length - 1];
        newActiveFileId = lastFile.id;
        newEditorContent = lastFile.content;
      } else {
        newActiveFileId = null;
        newEditorContent = "";
      }
    }

    set({
      openFiles: newFiles,
      activeFileId: newActiveFileId,
      editorContent: newEditorContent,
    });
  },

  closeAllFiles: () => {
    set({
      openFiles: [],
      activeFileId: null,
      editorContent: "",
    });
  },

  handleAddFile: async (newFile, parentPath, writeFileSync, instance, saveTemplateData) => {
    const { templateData } = get();
    if (!templateData) return;

    let normalizedParts: { filename: string; fileExtension: string; fullName: string };
    let normalizedParentPath: string;
    let targetFilePath: string;
    try {
      normalizedParts = validateFileNameParts(newFile.filename, newFile.fileExtension ?? "");
      normalizedParentPath = parseProjectPathSegments(parentPath, { allowEmpty: true }).join("/");
      targetFilePath = buildCanonicalFilePath(
        normalizedParentPath,
        normalizedParts.filename,
        normalizedParts.fileExtension
      );
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Invalid file name");
      return;
    }

    const snapshot = captureSnapshot(get());

    try {
      const updatedTemplateData = JSON.parse(JSON.stringify(templateData)) as TemplateFolder;
      const currentFolder = getFolderByPath(updatedTemplateData, normalizedParentPath);

      if (hasSiblingNameConflict(currentFolder, normalizedParts.fullName)) {
        notifyError(`"${normalizedParts.fullName}" already exists in this folder`);
        return;
      }

      const normalizedFile: TemplateFile = {
        filename: normalizedParts.filename,
        fileExtension: normalizedParts.fileExtension,
        content: newFile.content || "",
      };

      currentFolder.items.push(normalizedFile);
      set({ templateData: updatedTemplateData });

      await saveTemplateData(updatedTemplateData);
      if (get().playgroundId !== snapshot.playgroundId) return;

      get().openFile(normalizedFile, targetFilePath);

      // Authoritative DB save succeeded; now sync to WebContainer if booted
      if (instance?.fs) {
        try {
          if (normalizedParentPath && instance.fs.mkdir) {
            await instance.fs.mkdir(normalizedParentPath, { recursive: true });
          }
          if (writeFileSync) {
            await writeFileSync(targetFilePath, normalizedFile.content);
          } else if (instance.fs.writeFile) {
            await instance.fs.writeFile(targetFilePath, normalizedFile.content);
          }
          webContainerManager.registerWorkspaceRootEntry(targetFilePath);
        } catch (syncError) {
          console.error("Error syncing new file to WebContainer:", syncError);
          const msg = `Created "${normalizedParts.fullName}" in database, but WebContainer sync failed`;
          get().recordContainerSyncFailure(snapshot.playgroundId, msg);
          notifyError(msg);
          return;
        }
      }

      notifySuccess(`Created file: ${normalizedParts.fullName}`);
    } catch (error) {
      restoreSnapshotIfSamePlayground(get, set, snapshot);
      console.error("Error adding file:", error);
      notifyError(error instanceof Error ? error.message : "Failed to create file");
    }
  },

  handleAddFolder: async (newFolder, parentPath, instance, saveTemplateData) => {
    const { templateData } = get();
    if (!templateData) return;

    let cleanFolderName: string;
    let normalizedParentPath: string;
    let targetFolderPath: string;
    try {
      cleanFolderName = assertSafeSegment(newFolder.folderName, "Folder name");
      normalizedParentPath = parseProjectPathSegments(parentPath, { allowEmpty: true }).join("/");
      targetFolderPath = joinProjectPath(normalizedParentPath, cleanFolderName);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Invalid folder name");
      return;
    }

    const snapshot = captureSnapshot(get());

    try {
      const updatedTemplateData = JSON.parse(JSON.stringify(templateData)) as TemplateFolder;
      const currentFolder = getFolderByPath(updatedTemplateData, normalizedParentPath);

      if (hasSiblingNameConflict(currentFolder, cleanFolderName)) {
        notifyError(`"${cleanFolderName}" already exists in this folder`);
        return;
      }

      const normalizedFolder: TemplateFolder = {
        folderName: cleanFolderName,
        items: Array.isArray(newFolder.items) ? newFolder.items : [],
      };
      currentFolder.items.push(normalizedFolder);
      set({ templateData: updatedTemplateData });

      await saveTemplateData(updatedTemplateData);
      if (get().playgroundId !== snapshot.playgroundId) return;

      if (instance?.fs?.mkdir) {
        try {
          await instance.fs.mkdir(targetFolderPath, { recursive: true });
          webContainerManager.registerWorkspaceRootEntry(targetFolderPath);
        } catch (syncError) {
          console.error("Error syncing new folder to WebContainer:", syncError);
          const msg = `Created folder "${cleanFolderName}" in database, but WebContainer sync failed`;
          get().recordContainerSyncFailure(snapshot.playgroundId, msg);
          notifyError(msg);
          return;
        }
      }

      notifySuccess(`Created folder: ${cleanFolderName}`);
    } catch (error) {
      restoreSnapshotIfSamePlayground(get, set, snapshot);
      console.error("Error adding folder:", error);
      notifyError(error instanceof Error ? error.message : "Failed to create folder");
    }
  },

  handleDeleteFile: async (file, parentPath, saveTemplateData, instance) => {
    const { templateData } = get();
    if (!templateData) return;

    let normalizedParentPath: string;
    let targetFullName: string;
    let targetFilePath: string;
    try {
      normalizedParentPath = parseProjectPathSegments(parentPath, { allowEmpty: true }).join("/");
      targetFullName = formatFileName(file.filename, file.fileExtension);
      assertSafeSegment(targetFullName, "File name");
      targetFilePath = buildCanonicalFilePath(
        normalizedParentPath,
        file.filename,
        file.fileExtension
      );
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Invalid file path");
      return;
    }

    const snapshot = captureSnapshot(get());

    try {
      const updatedTemplateData = JSON.parse(
        JSON.stringify(templateData)
      ) as TemplateFolder;
      const currentFolder = getFolderByPath(updatedTemplateData, normalizedParentPath);

      const initialLength = currentFolder.items.length;
      currentFolder.items = currentFolder.items.filter(
        (item) =>
          !("filename" in item) ||
          formatFileName(item.filename, item.fileExtension) !== targetFullName
      );

      if (currentFolder.items.length === initialLength) {
        notifyError(`File not found: ${targetFullName}`);
        return;
      }

      if (get().openFiles.some((f) => f.id === targetFilePath)) {
        get().closeFile(targetFilePath);
      }

      set({ templateData: updatedTemplateData });

      await saveTemplateData(updatedTemplateData);
      if (get().playgroundId !== snapshot.playgroundId) return;

      if (instance?.fs?.rm) {
        try {
          await instance.fs.rm(targetFilePath, { recursive: true, force: true });
        } catch (syncError) {
          console.error("Error deleting file from WebContainer:", syncError);
          const msg = `Deleted "${targetFullName}" from database, but WebContainer removal failed`;
          get().recordContainerSyncFailure(snapshot.playgroundId, msg, [targetFilePath]);
          notifyError(msg);
          return;
        }
      } else {
        set((state) => ({
          pendingContainerRemovals: Array.from(
            new Set([...state.pendingContainerRemovals, targetFilePath])
          ),
        }));
      }

      notifySuccess(`Deleted file: ${targetFullName}`);
    } catch (error) {
      restoreSnapshotIfSamePlayground(get, set, snapshot);
      console.error("Error deleting file:", error);
      notifyError(error instanceof Error ? error.message : "Failed to delete file");
    }
  },

  handleDeleteFolder: async (folder, parentPath, saveTemplateData, instance) => {
    const { templateData } = get();
    if (!templateData) return;

    let normalizedParentPath: string;
    let cleanFolderName: string;
    let targetFolderPath: string;
    try {
      normalizedParentPath = parseProjectPathSegments(parentPath, { allowEmpty: true }).join("/");
      cleanFolderName = assertSafeSegment(folder.folderName, "Folder name");
      targetFolderPath = joinProjectPath(normalizedParentPath, cleanFolderName);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Invalid folder path");
      return;
    }

    const snapshot = captureSnapshot(get());

    try {
      const updatedTemplateData = JSON.parse(
        JSON.stringify(templateData)
      ) as TemplateFolder;
      const currentFolder = getFolderByPath(updatedTemplateData, normalizedParentPath);

      const initialLength = currentFolder.items.length;
      currentFolder.items = currentFolder.items.filter(
        (item) =>
          !("folderName" in item) || item.folderName !== cleanFolderName
      );

      if (currentFolder.items.length === initialLength) {
        notifyError(`Folder not found: ${cleanFolderName}`);
        return;
      }

      const remainingOpenFiles = get().openFiles.filter(
        (f) => !isPathWithinFolder(f.id, targetFolderPath)
      );
      const currentActiveId = get().activeFileId;
      let nextActiveId = currentActiveId;
      let nextEditorContent = get().editorContent;

      if (currentActiveId && isPathWithinFolder(currentActiveId, targetFolderPath)) {
        if (remainingOpenFiles.length > 0) {
          const fallback = remainingOpenFiles[remainingOpenFiles.length - 1];
          nextActiveId = fallback.id;
          nextEditorContent = fallback.content;
        } else {
          nextActiveId = null;
          nextEditorContent = "";
        }
      }

      set({
        templateData: updatedTemplateData,
        openFiles: remainingOpenFiles,
        activeFileId: nextActiveId,
        editorContent: nextEditorContent,
      });

      await saveTemplateData(updatedTemplateData);
      if (get().playgroundId !== snapshot.playgroundId) return;

      if (instance?.fs?.rm) {
        try {
          await instance.fs.rm(targetFolderPath, { recursive: true, force: true });
        } catch (syncError) {
          console.error("Error deleting folder from WebContainer:", syncError);
          const msg = `Deleted folder "${cleanFolderName}" from database, but WebContainer removal failed`;
          get().recordContainerSyncFailure(snapshot.playgroundId, msg, [targetFolderPath]);
          notifyError(msg);
          return;
        }
      } else {
        set((state) => ({
          pendingContainerRemovals: Array.from(
            new Set([...state.pendingContainerRemovals, targetFolderPath])
          ),
        }));
      }

      notifySuccess(`Deleted folder: ${cleanFolderName}`);
    } catch (error) {
      restoreSnapshotIfSamePlayground(get, set, snapshot);
      console.error("Error deleting folder:", error);
      notifyError(error instanceof Error ? error.message : "Failed to delete folder");
    }
  },

  handleRenameFile: async (
    file,
    newFilename,
    newExtension,
    parentPath,
    saveTemplateData,
    instance
  ) => {
    const { templateData, openFiles, activeFileId } = get();
    if (!templateData) return;

    let normalizedParentPath: string;
    let normalizedNewParts: { filename: string; fileExtension: string; fullName: string };
    let oldFullName: string;
    let oldFilePath: string;
    let newFilePath: string;
    try {
      normalizedParentPath = parseProjectPathSegments(parentPath, { allowEmpty: true }).join("/");
      normalizedNewParts = validateFileNameParts(newFilename, newExtension);
      oldFullName = formatFileName(file.filename, file.fileExtension);
      oldFilePath = buildCanonicalFilePath(
        normalizedParentPath,
        file.filename,
        file.fileExtension
      );
      newFilePath = buildCanonicalFilePath(
        normalizedParentPath,
        normalizedNewParts.filename,
        normalizedNewParts.fileExtension
      );
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Invalid file name");
      return;
    }

    if (oldFilePath === newFilePath) {
      return;
    }

    const snapshot = captureSnapshot(get());

    try {
      const updatedTemplateData = JSON.parse(
        JSON.stringify(templateData)
      ) as TemplateFolder;
      const currentFolder = getFolderByPath(updatedTemplateData, normalizedParentPath);

      const fileIndex = currentFolder.items.findIndex(
        (item) =>
          "filename" in item &&
          formatFileName(item.filename, item.fileExtension) === oldFullName
      );

      if (fileIndex === -1) {
        notifyError(`File not found: ${oldFullName}`);
        return;
      }

      if (
        hasSiblingNameConflict(currentFolder, normalizedNewParts.fullName, {
          type: "file",
          filename: file.filename,
          fileExtension: file.fileExtension,
        })
      ) {
        notifyError(`"${normalizedNewParts.fullName}" already exists in this folder`);
        return;
      }

      const existingFile = currentFolder.items[fileIndex] as TemplateFile;
      const updatedFile: TemplateFile = {
        ...existingFile,
        filename: normalizedNewParts.filename,
        fileExtension: normalizedNewParts.fileExtension,
      };
      currentFolder.items[fileIndex] = updatedFile;

      const updatedOpenFiles = openFiles.map((f) =>
        f.id === oldFilePath
          ? {
              ...f,
              id: newFilePath,
              filename: normalizedNewParts.filename,
              fileExtension: normalizedNewParts.fileExtension,
            }
          : f
      );

      set({
        templateData: updatedTemplateData,
        openFiles: updatedOpenFiles,
        activeFileId: activeFileId === oldFilePath ? newFilePath : activeFileId,
      });

      await saveTemplateData(updatedTemplateData);
      if (get().playgroundId !== snapshot.playgroundId) return;

      if (instance?.fs) {
        try {
          if (normalizedParentPath && instance.fs.mkdir) {
            await instance.fs.mkdir(normalizedParentPath, { recursive: true });
          }
          if (instance.fs.rename) {
            await instance.fs.rename(oldFilePath, newFilePath);
          } else {
            const matchingOpenFile = updatedOpenFiles.find((f) => f.id === newFilePath);
            if (instance.fs.writeFile) {
              await instance.fs.writeFile(
                newFilePath,
                matchingOpenFile ? matchingOpenFile.originalContent : updatedFile.content || ""
              );
            }
            if (instance.fs.rm) {
              await instance.fs.rm(oldFilePath, { force: true });
            }
          }
          webContainerManager.registerWorkspaceRootEntry(newFilePath);
        } catch (syncError) {
          console.error("Error renaming file in WebContainer:", syncError);
          const msg = `Renamed to "${normalizedNewParts.fullName}" in database, but WebContainer rename failed`;
          get().recordContainerSyncFailure(snapshot.playgroundId, msg, [oldFilePath]);
          notifyError(msg);
          return;
        }
      } else {
        set((state) => ({
          pendingContainerRemovals: Array.from(
            new Set([...state.pendingContainerRemovals, oldFilePath])
          ),
        }));
      }

      notifySuccess(`Renamed file to: ${normalizedNewParts.fullName}`);
    } catch (error) {
      restoreSnapshotIfSamePlayground(get, set, snapshot);
      console.error("Error renaming file:", error);
      notifyError(error instanceof Error ? error.message : "Failed to rename file");
    }
  },

  handleRenameFolder: async (
    folder,
    newFolderName,
    parentPath,
    saveTemplateData,
    instance
  ) => {
    const { templateData, openFiles, activeFileId } = get();
    if (!templateData) return;

    let normalizedParentPath: string;
    let cleanOldName: string;
    let cleanNewName: string;
    let oldFolderPath: string;
    let newFolderPath: string;
    try {
      normalizedParentPath = parseProjectPathSegments(parentPath, { allowEmpty: true }).join("/");
      cleanOldName = assertSafeSegment(folder.folderName, "Folder name");
      cleanNewName = assertSafeSegment(newFolderName, "Folder name");
      oldFolderPath = joinProjectPath(normalizedParentPath, cleanOldName);
      newFolderPath = joinProjectPath(normalizedParentPath, cleanNewName);
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Invalid folder name");
      return;
    }

    if (oldFolderPath === newFolderPath) {
      return;
    }

    const snapshot = captureSnapshot(get());

    try {
      const updatedTemplateData = JSON.parse(
        JSON.stringify(templateData)
      ) as TemplateFolder;
      const currentFolder = getFolderByPath(updatedTemplateData, normalizedParentPath);

      const folderIndex = currentFolder.items.findIndex(
        (item) => "folderName" in item && item.folderName === cleanOldName
      );

      if (folderIndex === -1) {
        notifyError(`Folder not found: ${cleanOldName}`);
        return;
      }

      if (
        hasSiblingNameConflict(currentFolder, cleanNewName, {
          type: "folder",
          folderName: cleanOldName,
        })
      ) {
        notifyError(`"${cleanNewName}" already exists in this folder`);
        return;
      }

      const existingFolder = currentFolder.items[folderIndex] as TemplateFolder;
      currentFolder.items[folderIndex] = {
        ...existingFolder,
        folderName: cleanNewName,
      };

      const updatedOpenFiles = openFiles.map((f) =>
        isPathWithinFolder(f.id, oldFolderPath)
          ? { ...f, id: rewritePathPrefix(f.id, oldFolderPath, newFolderPath) }
          : f
      );
      const nextActiveFileId =
        activeFileId && isPathWithinFolder(activeFileId, oldFolderPath)
          ? rewritePathPrefix(activeFileId, oldFolderPath, newFolderPath)
          : activeFileId;

      set({
        templateData: updatedTemplateData,
        openFiles: updatedOpenFiles,
        activeFileId: nextActiveFileId,
      });

      await saveTemplateData(updatedTemplateData);
      if (get().playgroundId !== snapshot.playgroundId) return;

      if (instance?.fs) {
        try {
          if (normalizedParentPath && instance.fs.mkdir) {
            await instance.fs.mkdir(normalizedParentPath, { recursive: true });
          }
          if (instance.fs.rename) {
            await instance.fs.rename(oldFolderPath, newFolderPath);
          } else {
            await writeFolderTreeToContainer(
              currentFolder.items[folderIndex] as TemplateFolder,
              instance.fs,
              newFolderPath
            );
            if (instance.fs.rm) {
              await instance.fs.rm(oldFolderPath, { recursive: true, force: true });
            }
          }
          webContainerManager.registerWorkspaceRootEntry(newFolderPath);
        } catch (syncError) {
          console.error("Error renaming folder in WebContainer:", syncError);
          const msg = `Renamed folder to "${cleanNewName}" in database, but WebContainer rename failed`;
          get().recordContainerSyncFailure(snapshot.playgroundId, msg, [oldFolderPath]);
          notifyError(msg);
          return;
        }
      } else {
        set((state) => ({
          pendingContainerRemovals: Array.from(
            new Set([...state.pendingContainerRemovals, oldFolderPath])
          ),
        }));
      }

      notifySuccess(`Renamed folder to: ${cleanNewName}`);
    } catch (error) {
      restoreSnapshotIfSamePlayground(get, set, snapshot);
      console.error("Error renaming folder:", error);
      notifyError(error instanceof Error ? error.message : "Failed to rename folder");
    }
  },

  updateFileContent: (fileId, content) => {
    set((state) => ({
      openFiles: state.openFiles.map((file) =>
        file.id === fileId
          ? {
              ...file,
              content,
              hasUnsavedChanges: content !== file.originalContent,
            }
          : file
      ),
      editorContent:
        fileId === state.activeFileId ? content : state.editorContent,
    }));
  },
}));
