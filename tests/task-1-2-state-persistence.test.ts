import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import type { TemplateFolder } from "@/modules/playground/lib/path-to-json";

interface MockUser {
  id?: string;
}

interface MockTemplateFileRow {
  id: string;
  playgroundId: string;
  content: unknown;
}

interface MockPlaygroundRecord {
  id: string;
  title: string;
  description: string | null;
  template: string;
  userId: string;
  templateFile: MockTemplateFileRow[];
}

interface MockToast {
  title: string;
  type: string;
}

interface TxMockState {
  currentUser: MockUser | null;
  playgrounds: Map<string, MockPlaygroundRecord>;
  templateFiles: Map<string, MockTemplateFileRow>;
  failNextTemplateFileCreate: boolean;
  seq: number;
}

function makeSampleNestedTree(appContent = "export default function App() { return 1; }"): TemplateFolder {
  return {
    folderName: "Root",
    items: [
      { filename: "package", fileExtension: "json", content: '{"name":"app"}' },
      {
        folderName: "src",
        items: [
          { filename: "index", fileExtension: "ts", content: "console.log('src');" },
          {
            folderName: "components",
            items: [{ filename: "App", fileExtension: "tsx", content: appContent }],
          },
        ],
      },
      {
        folderName: "utils",
        items: [{ filename: "index", fileExtension: "ts", content: "console.log('utils');" }],
      },
    ],
  };
}

function cloneState(state: TxMockState): {
  playgrounds: Map<string, MockPlaygroundRecord>;
  templateFiles: Map<string, MockTemplateFileRow>;
  seq: number;
} {
  return {
    playgrounds: new Map(
      Array.from(state.playgrounds.entries()).map(([k, v]) => [
        k,
        {
          ...v,
          templateFile: v.templateFile.map((tf) => ({
            ...tf,
            content:
              typeof tf.content === "object" && tf.content !== null
                ? JSON.parse(JSON.stringify(tf.content))
                : tf.content,
          })),
        },
      ])
    ),
    templateFiles: new Map(
      Array.from(state.templateFiles.entries()).map(([k, v]) => [
        k,
        {
          ...v,
          content:
            typeof v.content === "object" && v.content !== null
              ? JSON.parse(JSON.stringify(v.content))
              : v.content,
        },
      ])
    ),
    seq: state.seq,
  };
}

function setupTask12Mocks(compiledRoot: string) {
  const toasts: MockToast[] = [];
  const state: TxMockState = {
    currentUser: { id: "user-a" },
    playgrounds: new Map(),
    templateFiles: new Map(),
    failNextTemplateFileCreate: false,
    seq: 0,
  };

  const treeA = makeSampleNestedTree("export const v = 'A';");
  const tfA: MockTemplateFileRow = {
    id: "tf-pg-a",
    playgroundId: "pg-a",
    content: JSON.stringify(treeA),
  };
  state.playgrounds.set("pg-a", {
    id: "pg-a",
    title: "Project A",
    description: "Nested workspace",
    template: "REACT",
    userId: "user-a",
    templateFile: [tfA],
  });
  state.templateFiles.set("pg-a", tfA);

  state.playgrounds.set("pg-empty", {
    id: "pg-empty",
    title: "Empty Project",
    description: null,
    template: "NEXTJS",
    userId: "user-a",
    templateFile: [],
  });

  const buildDbOps = (targetState: TxMockState) => ({
    playground: {
      findMany: async (args: { where?: { userId?: string } }) => {
        const uid = args?.where?.userId;
        const list = Array.from(targetState.playgrounds.values());
        return uid ? list.filter((p) => p.userId === uid) : list;
      },
      findUnique: async (args: { where: { id: string } }) =>
        targetState.playgrounds.get(args.where.id) ?? null,
      findFirst: async (args: { where: { id: string; userId?: string } }) => {
        const pg = targetState.playgrounds.get(args.where.id);
        if (!pg) return null;
        if (args.where.userId && pg.userId !== args.where.userId) return null;
        return {
          ...pg,
          templateFile: targetState.templateFiles.has(pg.id)
            ? [targetState.templateFiles.get(pg.id)!]
            : [],
        };
      },
      create: async (args: {
        data: { title: string; description: string | null; template: string; userId: string };
      }) => {
        targetState.seq += 1;
        const created: MockPlaygroundRecord = {
          id: `pg-copy-${targetState.seq}`,
          title: args.data.title,
          description: args.data.description ?? null,
          template: args.data.template,
          userId: args.data.userId,
          templateFile: [],
        };
        targetState.playgrounds.set(created.id, created);
        return created;
      },
      update: async () => {
        throw new Error("Unexpected update");
      },
      delete: async () => {
        throw new Error("Unexpected delete");
      },
    },
    templateFile: {
      create: async (args: { data: { playgroundId: string; content: unknown } }) => {
        if (targetState.failNextTemplateFileCreate) {
          throw new Error("Simulated templateFile DB failure");
        }
        targetState.seq += 1;
        const row: MockTemplateFileRow = {
          id: `tf-${targetState.seq}`,
          playgroundId: args.data.playgroundId,
          content: args.data.content,
        };
        targetState.templateFiles.set(args.data.playgroundId, row);
        const pg = targetState.playgrounds.get(args.data.playgroundId);
        if (pg) {
          pg.templateFile = [row];
        }
        return row;
      },
      upsert: async (args: {
        where: { playgroundId: string };
        update: { content: unknown };
        create: { playgroundId: string; content: unknown };
      }) => {
        const pgId = args.where.playgroundId;
        const existing = targetState.templateFiles.get(pgId);
        if (existing) {
          existing.content = args.update.content;
          return existing;
        }
        targetState.seq += 1;
        const created: MockTemplateFileRow = {
          id: `tf-${targetState.seq}`,
          playgroundId: pgId,
          content: args.create.content,
        };
        targetState.templateFiles.set(pgId, created);
        const pg = targetState.playgrounds.get(pgId);
        if (pg) pg.templateFile = [created];
        return created;
      },
    },
    starmark: {
      upsert: async () => ({}),
      deleteMany: async () => ({ count: 0 }),
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const snapshot = cloneState(targetState);
      try {
        return await fn(buildDbOps(targetState));
      } catch (err) {
        targetState.playgrounds = snapshot.playgrounds;
        targetState.templateFiles = snapshot.templateFiles;
        targetState.seq = snapshot.seq;
        throw err;
      }
    },
  });

  const mockDb = buildDbOps(state);
  const mockAuthActions = { currentUser: async () => state.currentUser };
  const mockNextCache = { revalidatePath: () => {} };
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

  modAny._load = function patchedLoad(request: string, parent: NodeModule | null, isMain: boolean) {
    if (request === "@/lib/db") return { db: mockDb };
    if (request === "@/modules/auth/actions") return mockAuthActions;
    if (request === "@/components/ui/toast") return mockToast;
    if (request === "next/cache") return mockNextCache;
    if (request.startsWith("@/")) {
      return originalLoad.call(this, path.join(compiledRoot, request.slice(2)), parent, isMain);
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  const normalizedRoot = path.normalize(compiledRoot);
  for (const cachedKey of Object.keys(require.cache)) {
    if (cachedKey.startsWith(normalizedRoot)) {
      delete require.cache[cachedKey];
    }
  }

  return {
    state,
    toasts,
    restore: () => {
      modAny._load = originalLoad;
      for (const cachedKey of Object.keys(require.cache)) {
        if (cachedKey.startsWith(normalizedRoot)) {
          delete require.cache[cachedKey];
        }
      }
    },
  };
}

export async function runTask12StatePersistenceTests(compiledRoot: string) {
  const { state, toasts, restore } = setupTask12Mocks(compiledRoot);

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useFileExplorer } = require(path.join(compiledRoot, "modules/playground/hooks/useFileExplorer.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { buildSaveBatchTree } = require(path.join(compiledRoot, "modules/playground/lib/workspace-save.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { parseSavedTemplateContent } = require(path.join(compiledRoot, "modules/playground/hooks/usePlayground.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const dashboardActions = require(path.join(compiledRoot, "modules/dashboard/actions/index.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const playgroundActions = require(path.join(compiledRoot, "modules/playground/actions/index.js"));

    // ------------------------------------------------------------
    // 1. Zustand State Isolation Across Project Switching
    // ------------------------------------------------------------
    {
      const treeA = makeSampleNestedTree("export const project = 'A';");
      const treeB = makeSampleNestedTree("export const project = 'B';");

      useFileExplorer.getState().resetExplorer("pg-a");
      useFileExplorer.getState().initializeWorkspace("pg-a", treeA);

      const srcFolderA = treeA.items.find((i) => "folderName" in i && i.folderName === "src") as TemplateFolder;
      const srcIndexA = srcFolderA.items.find((i) => "filename" in i && i.filename === "index");
      assert.ok(srcIndexA && "filename" in srcIndexA);

      useFileExplorer.getState().openFile(srcIndexA);
      assert.equal(useFileExplorer.getState().openFiles.length, 1);
      const fileIdA = useFileExplorer.getState().openFiles[0].id;
      useFileExplorer.getState().updateFileContent(fileIdA, "modified A content");
      assert.equal(useFileExplorer.getState().openFiles[0].hasUnsavedChanges, true);

      // Switching to Project B must wipe Project A's openFiles, activeFileId, editorContent, templateData
      useFileExplorer.getState().resetExplorer("pg-b");
      useFileExplorer.getState().initializeWorkspace("pg-b", treeB);
      assert.equal(useFileExplorer.getState().playgroundId, "pg-b");
      assert.equal(useFileExplorer.getState().openFiles.length, 0);
      assert.equal(useFileExplorer.getState().activeFileId, null);
      assert.equal(useFileExplorer.getState().editorContent, "");
      assert.deepEqual(useFileExplorer.getState().templateData, treeB);

      // Stale markFilesSaved from pg-a must be ignored while pg-b is active
      useFileExplorer.getState().markFilesSaved("pg-a", [{ id: fileIdA, content: "stale" }], treeA);
      assert.deepEqual(useFileExplorer.getState().templateData, treeB);

      // Editing a file in pg-b while a save is in-flight preserves hasUnsavedChanges
      const pkgB = treeB.items.find((i) => "filename" in i && i.filename === "package");
      assert.ok(pkgB && "filename" in pkgB);
      useFileExplorer.getState().openFile(pkgB);
      const pkgId = useFileExplorer.getState().openFiles[0].id;
      useFileExplorer.getState().updateFileContent(pkgId, '{"name":"v1"}');
      // Simulate user typing v2 while v1 DB save is in flight
      useFileExplorer.getState().updateFileContent(pkgId, '{"name":"v2"}');
      useFileExplorer.getState().markFilesSaved("pg-b", [{ id: pkgId, content: '{"name":"v1"}' }], treeB);
      assert.equal(useFileExplorer.getState().openFiles[0].originalContent, '{"name":"v1"}');
      assert.equal(useFileExplorer.getState().openFiles[0].content, '{"name":"v2"}');
      assert.equal(useFileExplorer.getState().openFiles[0].hasUnsavedChanges, true);

      // Saving v2 clears hasUnsavedChanges cleanly
      useFileExplorer.getState().markFilesSaved("pg-b", [{ id: pkgId, content: '{"name":"v2"}' }], treeB);
      assert.equal(useFileExplorer.getState().openFiles[0].hasUnsavedChanges, false);
    }

    // ------------------------------------------------------------
    // 2. Persistence Failure Rollback in Zustand Tree Mutations
    // ------------------------------------------------------------
    {
      const tree = makeSampleNestedTree();
      useFileExplorer.getState().resetExplorer("pg-rollback");
      useFileExplorer.getState().initializeWorkspace("pg-rollback", tree);
      toasts.length = 0;

      const failingSave = async () => {
        throw new Error("Simulated DB outage");
      };

      await useFileExplorer.getState().handleAddFile(
        { filename: "broken", fileExtension: "ts", content: "" },
        "",
        async () => {},
        null,
        failingSave
      );

      // Rolled back: broken.ts must NOT remain in templateData, no success toast allowed
      const currentItems = useFileExplorer.getState().templateData!.items;
      assert.equal(
        currentItems.some((i: { filename?: string }) => i.filename === "broken"),
        false
      );
      assert.equal(toasts.some((t) => t.type === "success"), false);
      assert.equal(toasts.some((t) => t.type === "error"), true);
    }

    // ------------------------------------------------------------
    // 3. Atomic Save All & Path-Isolated Tree Updates + Content Parsing
    // ------------------------------------------------------------
    {
      const tree = makeSampleNestedTree();
      useFileExplorer.getState().resetExplorer("pg-batch");
      useFileExplorer.getState().initializeWorkspace("pg-batch", tree);

      const pkg = tree.items.find((i) => "filename" in i && i.filename === "package")!;
      const srcFolder = tree.items.find((i) => "folderName" in i && i.folderName === "src") as TemplateFolder;
      const srcIndex = srcFolder.items.find((i) => "filename" in i && i.filename === "index")!;
      const compFolder = srcFolder.items.find((i) => "folderName" in i && i.folderName === "components") as TemplateFolder;
      const appTsx = compFolder.items[0];
      assert.ok("filename" in pkg && "filename" in srcIndex && "filename" in appTsx);

      useFileExplorer.getState().openFile(pkg);
      useFileExplorer.getState().openFile(srcIndex);
      useFileExplorer.getState().openFile(appTsx);

      const [fPkg, fSrcIdx, fApp] = useFileExplorer.getState().openFiles;
      useFileExplorer.getState().updateFileContent(fPkg.id, '{"name":"updated-all"}');
      useFileExplorer.getState().updateFileContent(fSrcIdx.id, "// updated src/index.ts");
      useFileExplorer.getState().updateFileContent(fApp.id, "export default function App() { return 42; }");

      const unsaved = useFileExplorer
        .getState()
        .openFiles.filter((f: { hasUnsavedChanges: boolean }) => f.hasUnsavedChanges);
      const batch = buildSaveBatchTree(useFileExplorer.getState().templateData!, unsaved);

      assert.equal(batch.missingFiles.length, 0);
      assert.equal(batch.filesToSync.length, 3);

      // Verify all 3 files updated in one tree AND utils/index.ts was NOT overwritten by src/index.ts
      const savedPkg = batch.updatedTree.items[0] as { content: string };
      const savedSrc = batch.updatedTree.items[1] as TemplateFolder;
      const savedSrcIdx = savedSrc.items[0] as { content: string };
      const savedApp = (savedSrc.items[1] as TemplateFolder).items[0] as { content: string };
      const savedUtilsIdx = (batch.updatedTree.items[2] as TemplateFolder).items[0] as { content: string };

      assert.equal(savedPkg.content, '{"name":"updated-all"}');
      assert.equal(savedSrcIdx.content, "// updated src/index.ts");
      assert.equal(savedApp.content, "export default function App() { return 42; }");
      assert.equal(savedUtilsIdx.content, "console.log('utils');");

      // parseSavedTemplateContent handles stringified and object payloads safely
      assert.deepEqual(parseSavedTemplateContent(JSON.stringify(tree)), tree);
      assert.deepEqual(parseSavedTemplateContent(tree), tree);
      assert.equal(parseSavedTemplateContent(null), null);
      assert.equal(parseSavedTemplateContent({}), null);
    }

    // ------------------------------------------------------------
    // 4. Transactional Project Duplication & Isolation
    // ------------------------------------------------------------
    {
      state.currentUser = { id: "user-a" };

      // A. Duplicating nested project clones full hierarchy & contents into an independent record
      const dup = await dashboardActions.duplicatePlaygroundById("pg-a");
      assert.notEqual(dup.id, "pg-a");
      assert.equal(dup.userId, "user-a");
      assert.equal(dup.title, "Project A (copy)");
      assert.equal(dup.template, "REACT");

      const origTf = state.templateFiles.get("pg-a")!;
      const dupTf = state.templateFiles.get(dup.id)!;
      assert.ok(dupTf);
      assert.notEqual(dupTf.id, origTf.id);
      assert.notEqual(dupTf.playgroundId, origTf.playgroundId);

      const dupParsed = JSON.parse(dupTf.content as string) as TemplateFolder;
      assert.deepEqual(dupParsed, JSON.parse(origTf.content as string));

      // Modifying duplicate does NOT mutate original, and vice versa
      const modifiedDupTree = makeSampleNestedTree("export const v = 'DUP_ONLY';");
      await playgroundActions.SaveUpdatedCode(dup.id, modifiedDupTree);

      const origAfterDupEdit = await playgroundActions.getPlaygroundById("pg-a");
      const dupAfterDupEdit = await playgroundActions.getPlaygroundById(dup.id);
      assert.notEqual(
        origAfterDupEdit?.templateFile?.[0]?.content,
        dupAfterDupEdit?.templateFile?.[0]?.content
      );
      assert.ok(String(origAfterDupEdit?.templateFile?.[0]?.content).includes("export const v = 'A'"));
      assert.ok(String(dupAfterDupEdit?.templateFile?.[0]?.content).includes("DUP_ONLY"));

      // B. Duplicating an empty project (0 saved TemplateFile records) succeeds cleanly
      const dupEmpty = await dashboardActions.duplicatePlaygroundById("pg-empty");
      assert.equal(dupEmpty.title, "Empty Project (copy)");
      assert.equal(state.templateFiles.has(dupEmpty.id), false);

      // C. Failed templateFile write rolls back transaction with zero partial Playground records
      const countBeforeFail = state.playgrounds.size;
      state.failNextTemplateFileCreate = true;
      await assert.rejects(
        () => dashboardActions.duplicatePlaygroundById("pg-a"),
        /Simulated templateFile DB failure/
      );
      state.failNextTemplateFileCreate = false;
      assert.equal(state.playgrounds.size, countBeforeFail);

      // D. Ownership check remains enforced (User B cannot duplicate User A's project)
      state.currentUser = { id: "user-b" };
      await assert.rejects(() => dashboardActions.duplicatePlaygroundById("pg-a"), /Forbidden/);
    }

    console.log("ALL TASK 1.2 STATE & PERSISTENCE TESTS PASSED");
  } finally {
    restore();
  }
}
