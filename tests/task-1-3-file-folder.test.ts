import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import type { TemplateFolder } from "@/modules/playground/lib/path-to-json";

interface MockToast {
  title: string;
  type: string;
}

interface FsCallLog {
  op: "mkdir" | "writeFile" | "rm" | "rename";
  args: unknown[];
}

function createMockWebContainerFs() {
  const files = new Map<string, string>();
  const dirs = new Set<string>([""]);
  const calls: FsCallLog[] = [];
  let failNextRename = false;
  let failNextRm = false;

  const ensureParentDirs = (targetPath: string) => {
    const parts = targetPath.split("/").filter(Boolean);
    let cur = "";
    for (let i = 0; i < parts.length - 1; i++) {
      cur = cur ? `${cur}/${parts[i]}` : parts[i];
      dirs.add(cur);
    }
  };

  return {
    files,
    dirs,
    calls,
    setFailNextRename(v: boolean) {
      failNextRename = v;
    },
    setFailNextRm(v: boolean) {
      failNextRm = v;
    },
    fs: {
      mkdir: async (dirPath: string) => {
        calls.push({ op: "mkdir", args: [dirPath] });
        const parts = dirPath.split("/").filter(Boolean);
        let cur = "";
        for (const p of parts) {
          cur = cur ? `${cur}/${p}` : p;
          dirs.add(cur);
        }
        return dirPath;
      },
      writeFile: async (filePath: string, data: string | Uint8Array) => {
        calls.push({ op: "writeFile", args: [filePath, data] });
        ensureParentDirs(filePath);
        files.set(filePath, typeof data === "string" ? data : Buffer.from(data).toString("utf8"));
      },
      rm: async (targetPath: string, opts?: { recursive?: boolean; force?: boolean }) => {
        calls.push({ op: "rm", args: [targetPath, opts] });
        if (failNextRm) {
          failNextRm = false;
          throw new Error("Simulated WebContainer rm failure");
        }
        files.delete(targetPath);
        for (const existing of Array.from(files.keys())) {
          if (existing.startsWith(`${targetPath}/`)) {
            files.delete(existing);
          }
        }
        dirs.delete(targetPath);
        for (const existingDir of Array.from(dirs)) {
          if (existingDir.startsWith(`${targetPath}/`)) {
            dirs.delete(existingDir);
          }
        }
      },
      rename: async (oldPath: string, newPath: string) => {
        calls.push({ op: "rename", args: [oldPath, newPath] });
        if (failNextRename) {
          failNextRename = false;
          throw new Error("Simulated WebContainer rename failure");
        }
        if (files.has(oldPath)) {
          const val = files.get(oldPath)!;
          files.delete(oldPath);
          ensureParentDirs(newPath);
          files.set(newPath, val);
          return;
        }
        // Directory rename
        const prefix = `${oldPath}/`;
        for (const existing of Array.from(files.keys())) {
          if (existing.startsWith(prefix)) {
            const val = files.get(existing)!;
            files.delete(existing);
            const moved = `${newPath}${existing.slice(oldPath.length)}`;
            ensureParentDirs(moved);
            files.set(moved, val);
          }
        }
        if (dirs.has(oldPath)) {
          dirs.delete(oldPath);
          dirs.add(newPath);
        }
        for (const existingDir of Array.from(dirs)) {
          if (existingDir.startsWith(prefix)) {
            dirs.delete(existingDir);
            dirs.add(`${newPath}${existingDir.slice(oldPath.length)}`);
          }
        }
      },
    },
  };
}

function setupTask13Mocks(compiledRoot: string) {
  const toasts: MockToast[] = [];
  const mockToast = {
    toast: {
      add: (entry: MockToast) => {
        toasts.push(entry);
      },
    },
  };

  const modAny = Module as unknown as {
    _load: (request: string, parent: NodeModule | null, isMain: boolean) => unknown;
  };
  const originalLoad = modAny._load;

  const normalizedRoot = path.normalize(compiledRoot);
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(normalizedRoot)) {
      delete require.cache[key];
    }
  }

  modAny._load = function patchedLoad(request: string, parent: NodeModule | null, isMain: boolean) {
    if (request === "@/components/ui/toast") return mockToast;
    if (request.startsWith("@/")) {
      return originalLoad.call(this, path.join(compiledRoot, request.slice(2)), parent, isMain);
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  return {
    toasts,
    restore: () => {
      modAny._load = originalLoad;
      for (const key of Object.keys(require.cache)) {
        if (key.startsWith(normalizedRoot)) {
          delete require.cache[key];
        }
      }
    },
  };
}

export async function runTask13FileFolderTests(compiledRoot: string) {
  const { toasts, restore } = setupTask13Mocks(compiledRoot);

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pathUtils = require(path.join(compiledRoot, "modules/playground/lib/path-utils.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const libIndex = require(path.join(compiledRoot, "modules/playground/lib/index.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { buildSaveBatchTree } = require(path.join(compiledRoot, "modules/playground/lib/workspace-save.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useFileExplorer } = require(path.join(compiledRoot, "modules/playground/hooks/useFileExplorer.js"));

    // ------------------------------------------------------------
    // 1. Canonical Path Normalization, Extensionless/Dotfiles & Safety
    // ------------------------------------------------------------
    {
      assert.equal(pathUtils.formatFileName("Dockerfile", ""), "Dockerfile");
      assert.equal(pathUtils.formatFileName("Makefile", ""), "Makefile");
      assert.equal(pathUtils.formatFileName(".env", ""), ".env");
      assert.equal(pathUtils.formatFileName("", "env"), ".env");
      assert.equal(pathUtils.formatFileName(".env", "local"), ".env.local");
      assert.equal(pathUtils.formatFileName("my.component.test", "ts"), "my.component.test.ts");

      assert.equal(
        pathUtils.buildCanonicalFilePath("src/components", "Header", "tsx"),
        "src/components/Header.tsx"
      );
      assert.equal(pathUtils.buildCanonicalFilePath("", "Dockerfile", ""), "Dockerfile");
      assert.equal(pathUtils.buildCanonicalFilePath("", ".env", ""), ".env");

      // Reject traversal, leading/trailing/duplicate slashes, backslashes, drive colons
      assert.throws(() => pathUtils.parseProjectPathSegments("../secret.ts"), /Unsafe|Invalid/);
      assert.throws(() => pathUtils.parseProjectPathSegments("src/../../secret.ts"), /Unsafe|Invalid/);
      assert.throws(() => pathUtils.parseProjectPathSegments("/abs/path.ts"), /Invalid/);
      assert.throws(() => pathUtils.parseProjectPathSegments("src//App.tsx"), /Invalid/);
      assert.throws(() => pathUtils.parseProjectPathSegments("src\\App.tsx"), /Invalid/);
      assert.throws(() => pathUtils.parseProjectPathSegments("C:file.ts"), /Invalid/);
      assert.throws(() => pathUtils.parseProjectPathSegments("", { allowEmpty: false }), /empty/);
      assert.throws(() => pathUtils.validateFileNameParts("../evil", "ts"), /invalid/i);
      assert.throws(() => pathUtils.validateFileNameParts("..", ""), /invalid/i);

      // Strict folder traversal throws instead of falling back to root
      const sampleRoot: TemplateFolder = {
        folderName: "Root",
        items: [{ folderName: "src", items: [] }],
      };
      assert.throws(() => pathUtils.getFolderByPath(sampleRoot, "src/nonexistent"), /Folder not found/);

      // Canonical generateFileId
      const genId = libIndex.generateFileId(
        { filename: "Header", fileExtension: "tsx", content: "" },
        {
          folderName: "Root",
          items: [
            {
              folderName: "src",
              items: [
                {
                  folderName: "components",
                  items: [{ filename: "Header", fileExtension: "tsx", content: "" }],
                },
              ],
            },
          ],
        }
      );
      assert.equal(genId, "src/components/Header.tsx");
    }

    // ------------------------------------------------------------
    // 2. Deeply Nested Folders, Extensionless/Dotfiles & Same-Name Files
    // ------------------------------------------------------------
    {
      const savedSnapshots: TemplateFolder[] = [];
      const saveOk = async (data: TemplateFolder) => {
        savedSnapshots.push(JSON.parse(JSON.stringify(data)) as TemplateFolder);
      };
      const wc = createMockWebContainerFs();
      const writeFileSync = async (p: string, c: string) => wc.fs.writeFile(p, c);

      const initialTree: TemplateFolder = {
        folderName: "Root",
        items: [
          {
            folderName: "src",
            items: [{ filename: "index", fileExtension: "ts", content: "src index" }],
          },
          {
            folderName: "utils",
            items: [{ filename: "index", fileExtension: "ts", content: "utils index" }],
          },
        ],
      };

      await wc.fs.writeFile("src/index.ts", "src index");
      await wc.fs.writeFile("utils/index.ts", "utils index");

      useFileExplorer.getState().resetExplorer("pg-nested");
      useFileExplorer.getState().initializeWorkspace("pg-nested", initialTree);

      // Create nested folder depth 2 & depth 3: src/features/auth
      await useFileExplorer
        .getState()
        .handleAddFolder({ folderName: "features", items: [] }, "src", wc, saveOk);
      await useFileExplorer
        .getState()
        .handleAddFolder({ folderName: "auth", items: [] }, "src/features", wc, saveOk);
      assert.ok(wc.dirs.has("src/features/auth"));

      // Create file inside depth-3 nested folder, plus root Dockerfile & .env
      await useFileExplorer.getState().handleAddFile(
        { filename: "session", fileExtension: "ts", content: "export const s = 1;" },
        "src/features/auth",
        writeFileSync,
        wc,
        saveOk
      );
      await useFileExplorer.getState().handleAddFile(
        { filename: "Dockerfile", fileExtension: "", content: "FROM node:20" },
        "",
        writeFileSync,
        wc,
        saveOk
      );
      await useFileExplorer.getState().handleAddFile(
        { filename: ".env", fileExtension: "", content: "PORT=3000" },
        "",
        writeFileSync,
        wc,
        saveOk
      );

      assert.equal(wc.files.get("src/features/auth/session.ts"), "export const s = 1;");
      assert.equal(wc.files.get("Dockerfile"), "FROM node:20");
      assert.equal(wc.files.get(".env"), "PORT=3000");

      // Duplicate filenames across src/index.ts and utils/index.ts stay isolated
      const latestTree = useFileExplorer.getState().templateData!;
      const srcIdx = pathUtils.findFileByCanonicalPath(latestTree, "src/index.ts")!;
      const utilsIdx = pathUtils.findFileByCanonicalPath(latestTree, "utils/index.ts")!;
      useFileExplorer.getState().openFile(srcIdx, "src/index.ts");
      useFileExplorer.getState().openFile(utilsIdx, "utils/index.ts");

      useFileExplorer.getState().updateFileContent("utils/index.ts", "updated utils only");
      const batch = buildSaveBatchTree(
        useFileExplorer.getState().templateData!,
        useFileExplorer.getState().openFiles.filter((f: { id: string }) => f.id === "utils/index.ts")
      );
      assert.equal(batch.filesToSync.length, 1);
      assert.equal(batch.filesToSync[0].filePath, "utils/index.ts");
      assert.equal(
        pathUtils.findFileByCanonicalPath(batch.updatedTree, "src/index.ts")?.content,
        "src index"
      );
      assert.equal(
        pathUtils.findFileByCanonicalPath(batch.updatedTree, "utils/index.ts")?.content,
        "updated utils only"
      );

      // Renaming file to extensionless ("Dockerfile.txt" -> "Dockerfile" or nested session.ts -> auth.config.ts)
      await useFileExplorer.getState().handleAddFile(
        { filename: "Dockerfile", fileExtension: "txt", content: "FROM node:22" },
        "src",
        writeFileSync,
        wc,
        saveOk
      );
      await useFileExplorer.getState().handleRenameFile(
        { filename: "Dockerfile", fileExtension: "txt", content: "FROM node:22" },
        "Dockerfile",
        "",
        "src",
        saveOk,
        wc
      );
      assert.equal(wc.files.has("src/Dockerfile.txt"), false);
      assert.equal(wc.files.get("src/Dockerfile"), "FROM node:22");
      assert.ok(useFileExplorer.getState().openFiles.some((f: { id: string }) => f.id === "src/Dockerfile"));

      // Deleting src/index.ts does NOT close or delete utils/index.ts
      await useFileExplorer
        .getState()
        .handleDeleteFile(srcIdx, "src", saveOk, wc);
      assert.equal(wc.files.has("src/index.ts"), false);
      assert.equal(wc.files.has("utils/index.ts"), true);
      assert.ok(useFileExplorer.getState().openFiles.some((f: { id: string }) => f.id === "utils/index.ts"));
      assert.equal(
        useFileExplorer.getState().openFiles.some((f: { id: string }) => f.id === "src/index.ts"),
        false
      );

      // Folder rename updates ALL open descendant tabs and WebContainer hierarchy
      const featuresFolder = pathUtils.getFolderByPath(
        useFileExplorer.getState().templateData!,
        "src/features"
      );
      assert.ok(featuresFolder);
      useFileExplorer.getState().setActiveFileId("src/features/auth/session.ts");
      await useFileExplorer.getState().handleRenameFolder(
        { folderName: "features", items: featuresFolder.items },
        "modules",
        "src",
        saveOk,
        wc
      );
      assert.equal(useFileExplorer.getState().activeFileId, "src/modules/auth/session.ts");
      assert.equal(wc.files.has("src/features/auth/session.ts"), false);
      assert.equal(wc.files.get("src/modules/auth/session.ts"), "export const s = 1;");

      // Deleting folder removes open descendants and deletes subtree in WebContainer
      const modulesFolder = pathUtils.getFolderByPath(
        useFileExplorer.getState().templateData!,
        "src/modules"
      );
      await useFileExplorer
        .getState()
        .handleDeleteFolder(modulesFolder, "src", saveOk, wc);
      assert.equal(
        useFileExplorer
          .getState()
          .openFiles.some((f: { id: string }) => f.id.startsWith("src/modules/")),
        false
      );
      assert.equal(wc.files.has("src/modules/auth/session.ts"), false);
      assert.notEqual(useFileExplorer.getState().activeFileId, "src/modules/auth/session.ts");
    }

    // ------------------------------------------------------------
    // 3. Collision Detection & DB Failure Rollback
    // ------------------------------------------------------------
    {
      const baseTree: TemplateFolder = {
        folderName: "Root",
        items: [
          { filename: "Dockerfile", fileExtension: "", content: "FROM alpine" },
          { folderName: "src", items: [] },
        ],
      };

      let saveCallCount = 0;
      const countingSave = async () => {
        saveCallCount += 1;
      };

      useFileExplorer.getState().resetExplorer("pg-guards");
      useFileExplorer.getState().initializeWorkspace("pg-guards", baseTree);
      toasts.length = 0;

      // Duplicate file & duplicate folder blocked without touching DB
      await useFileExplorer.getState().handleAddFile(
        { filename: "Dockerfile", fileExtension: "", content: "" },
        "",
        undefined,
        null,
        countingSave
      );
      await useFileExplorer.getState().handleAddFolder(
        { folderName: "src", items: [] },
        "",
        null,
        countingSave
      );
      assert.equal(saveCallCount, 0);
      assert.equal(useFileExplorer.getState().templateData!.items.length, 2);
      assert.equal(toasts.some((t) => t.type === "error"), true);

      // DB failure on rename rolls back Zustand completely (including activeFileId & openFiles)
      const srcFile: TemplateFolder = { folderName: "src", items: [] };
      useFileExplorer.getState().openFile(
        { filename: "Dockerfile", fileExtension: "", content: "FROM alpine" },
        "Dockerfile"
      );
      await useFileExplorer.getState().handleRenameFile(
        { filename: "Dockerfile", fileExtension: "", content: "FROM alpine" },
        "Containerfile",
        "",
        "",
        async () => {
          throw new Error("DB error");
        },
        null
      );
      assert.equal(useFileExplorer.getState().activeFileId, "Dockerfile");
      assert.ok(pathUtils.findFileByCanonicalPath(useFileExplorer.getState().templateData!, "Dockerfile"));

      await useFileExplorer.getState().handleDeleteFolder(
        srcFile,
        "",
        async () => {
          throw new Error("DB error");
        },
        null
      );
      assert.ok(pathUtils.getFolderByPath(useFileExplorer.getState().templateData!, "src"));
    }

    // ------------------------------------------------------------
    // 4. WebContainer Sync Failure Reporting & Safe Reconciliation
    // ------------------------------------------------------------
    {
      const wc = createMockWebContainerFs();
      const tree: TemplateFolder = {
        folderName: "Root",
        items: [{ filename: "index", fileExtension: "ts", content: "console.log(1);" }],
      };
      await wc.fs.writeFile("index.ts", "console.log(1);");

      useFileExplorer.getState().resetExplorer("pg-reconcile");
      useFileExplorer.getState().initializeWorkspace("pg-reconcile", tree);
      toasts.length = 0;

      // DB succeeds, WebContainer rename fails
      wc.setFailNextRename(true);
      await useFileExplorer.getState().handleRenameFile(
        { filename: "index", fileExtension: "ts", content: "console.log(1);" },
        "main",
        "ts",
        "",
        async () => {},
        wc
      );

      // Authoritative DB/Zustand updated to main.ts, sync error set, stale index.ts tracked
      assert.ok(pathUtils.findFileByCanonicalPath(useFileExplorer.getState().templateData!, "main.ts"));
      assert.ok(useFileExplorer.getState().containerSyncError);
      assert.deepEqual(useFileExplorer.getState().pendingContainerRemovals, ["index.ts"]);
      assert.equal(toasts.some((t) => t.type === "success"), false);
      assert.equal(toasts.some((t) => t.type === "error"), true);

      // Safe reconciliation cleans stale index.ts, writes main.ts, clears error state
      const ok = await useFileExplorer.getState().reconcileContainer(wc, "pg-reconcile");
      assert.equal(ok, true);
      assert.equal(useFileExplorer.getState().containerSyncError, null);
      assert.deepEqual(useFileExplorer.getState().pendingContainerRemovals, []);
      assert.equal(wc.files.has("index.ts"), false);
      assert.equal(wc.files.get("main.ts"), "console.log(1);");
    }

    // ------------------------------------------------------------
    // 5. Shared Operation Queue: Rapid Ops & Recovery After Failure
    // ------------------------------------------------------------
    {
      const queue = pathUtils.createAsyncOperationQueue();
      const order: string[] = [];

      const p1 = queue.enqueue(async () => {
        await new Promise((r) => setTimeout(r, 15));
        order.push("op1");
        return 1;
      });
      const p2 = queue
        .enqueue(async () => {
          order.push("op2-fail");
          throw new Error("boom");
        })
        .catch((e: Error) => e.message);
      const p3 = queue.enqueue(async () => {
        order.push("op3-recovered");
        return 3;
      });

      const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
      assert.equal(r1, 1);
      assert.equal(r2, "boom");
      assert.equal(r3, 3);
      assert.deepEqual(order, ["op1", "op2-fail", "op3-recovered"]);
    }

    // ------------------------------------------------------------
    // 6. Backward Compatibility: Legacy OpenFile Fallback Resolution
    // ------------------------------------------------------------
    {
      const legacyTree: TemplateFolder = {
        folderName: "Root",
        items: [{ filename: "App", fileExtension: "tsx", content: "old" }],
      };
      const legacyOpenFile = {
        id: "App.tsx/App.tsx", // old malformed format from pre-Task-1.3
        filename: "App",
        fileExtension: "tsx",
        content: "updated legacy",
        originalContent: "old",
        hasUnsavedChanges: true,
      };
      const batch = buildSaveBatchTree(legacyTree, [legacyOpenFile]);
      assert.equal(batch.filesToSync.length, 1);
      assert.equal(batch.filesToSync[0].filePath, "App.tsx");
      assert.equal(
        pathUtils.findFileByCanonicalPath(batch.updatedTree, "App.tsx")?.content,
        "updated legacy"
      );
    }

    console.log("ALL TASK 1.3 FILE & FOLDER MANAGEMENT TESTS PASSED");
  } finally {
    restore();
  }
}
