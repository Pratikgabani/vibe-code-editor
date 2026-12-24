import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

function installModuleMocks(compiledRoot: string, mocks: Record<string, unknown>) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Module = require("node:module");
  const originalLoad = Module._load;

  Module._load = function (request: string, parent: unknown, isMain: boolean) {
    if (request in mocks) {
      return mocks[request];
    }
    if (typeof request === "string" && request.startsWith("@/")) {
      const target = path.join(compiledRoot, request.slice(2));
      return originalLoad.call(this, target, parent, isMain);
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  return () => {
    Module._load = originalLoad;
  };
}

function createFakeWebContainer() {
  const files = new Map<string, string>();
  const dirs = new Set<string>(["unrelated-runtime-dir"]);
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  let teardownCount = 0;

  return {
    files,
    dirs,
    getTeardownCount: () => teardownCount,
    getListenerCount: (event: string) => listeners.get(event)?.size ?? 0,
    fs: {
      readdir: async (target: string) => {
        if (!target) {
          const roots = new Set<string>();
          for (const d of dirs) {
            const first = d.split("/")[0];
            if (first) roots.add(first);
          }
          for (const f of files.keys()) {
            const first = f.split("/")[0];
            if (first) roots.add(first);
          }
          return Array.from(roots);
        }
        return [];
      },
      mkdir: async (target: string) => {
        dirs.add(target.replace(/^\/+|\/+$/g, ""));
      },
      writeFile: async (target: string, data: string | Uint8Array) => {
        const clean = target.replace(/^\/+/, "");
        files.set(clean, typeof data === "string" ? data : Buffer.from(data).toString("utf8"));
      },
      rm: async (target: string, options?: { recursive?: boolean }) => {
        const clean = target.replace(/^\/+|\/+$/g, "");
        files.delete(clean);
        dirs.delete(clean);
        if (options?.recursive) {
          for (const k of Array.from(files.keys())) {
            if (k.startsWith(`${clean}/`)) files.delete(k);
          }
          for (const d of Array.from(dirs)) {
            if (d.startsWith(`${clean}/`)) dirs.delete(d);
          }
        }
      },
      rename: async (oldPath: string, newPath: string) => {
        const oldClean = oldPath.replace(/^\/+/, "");
        const newClean = newPath.replace(/^\/+/, "");
        if (files.has(oldClean)) {
          files.set(newClean, files.get(oldClean)!);
          files.delete(oldClean);
        }
      },
    },
    mount: async (tree: Record<string, unknown>) => {
      const walk = (node: Record<string, unknown>, prefix: string) => {
        for (const [key, value] of Object.entries(node)) {
          const full = prefix ? `${prefix}/${key}` : key;
          const entry = value as { file?: { contents: string }; directory?: Record<string, unknown> };
          if (entry.file) {
            files.set(full, entry.file.contents);
          } else if (entry.directory) {
            dirs.add(full);
            walk(entry.directory, full);
          }
        }
      };
      walk(tree, "");
    },
    spawn: async () => {
      let killed = false;
      let resolveExit!: (code: number) => void;
      const exit = new Promise<number>((r) => {
        resolveExit = r;
      });
      return {
        isKilled: () => killed,
        kill: () => {
          killed = true;
          resolveExit(143);
        },
        exit,
      };
    },
    on: (event: string, listener: (...args: unknown[]) => void) => {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(listener);
      return () => {
        set?.delete(listener);
      };
    },
    teardown: () => {
      teardownCount += 1;
    },
  };
}

export async function runTask19IntegrationTests(compiledRoot: string) {
  const repoRoot = process.cwd();
  const toasts: Array<{ title?: string; type?: string }> = [];

  const mockToast = {
    toast: {
      add: (payload: { title?: string; type?: string }) => {
        toasts.push(payload);
      },
    },
  };

  let mockUserId: string | null = "user-1";
  const dbPlaygrounds = new Map<
    string,
    {
      id: string;
      title: string;
      description: string | null;
      template: string;
      userId: string;
      templateFile: Array<{ content: string }>;
    }
  >();

  const mockDb = {
    db: {
      playground: {
        findUnique: async ({ where }: { where: { id: string } }) => {
          return dbPlaygrounds.get(where.id) ?? null;
        },
        findFirst: async ({ where }: { where: { id: string; userId?: string } }) => {
          const pg = dbPlaygrounds.get(where.id) ?? null;
          if (!pg) return null;
          if (where.userId && pg.userId !== where.userId) return null;
          return pg;
        },
        create: async ({
          data,
        }: {
          data: {
            title: string;
            description?: string | null;
            template: string;
            userId: string;
          };
        }) => {
          const id = `pg-${dbPlaygrounds.size + 1}`;
          const created = {
            id,
            title: data.title,
            description: data.description ?? null,
            template: data.template,
            userId: data.userId,
            templateFile: [],
          };
          dbPlaygrounds.set(id, created);
          return created;
        },
      },
      templateFile: {
        create: async ({ data }: { data: { playgroundId: string; content: string } }) => {
          const pg = dbPlaygrounds.get(data.playgroundId);
          if (pg) {
            pg.templateFile = [{ content: data.content }];
          }
          return data;
        },
        upsert: async ({
          where,
          create,
          update,
        }: {
          where: { playgroundId: string };
          create: { playgroundId: string; content: string };
          update: { content: string };
        }) => {
          const pg = dbPlaygrounds.get(where.playgroundId);
          if (pg) {
            pg.templateFile = [{ content: pg.templateFile.length ? update.content : create.content }];
          }
          return create;
        },
      },
      $transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(mockDb.db),
    },
  };

  const mockAuth = {
    auth: async () => (mockUserId ? { user: { id: mockUserId, role: "USER" } } : null),
  };

  const mockNextServer = {
    NextResponse: {
      json: (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
        status: init?.status ?? 200,
        headers: init?.headers ?? {},
        json: async () => body,
      }),
    },
  };

  const restore = installModuleMocks(compiledRoot, {
    "@/components/ui/toast": mockToast,
    "@/lib/db": mockDb,
    "@/auth": mockAuth,
    "next/server": mockNextServer,
    "next/cache": { revalidatePath: () => {} },
    "@/modules/playground/actions/index": {
      getPlaygroundById: async (id: string) => dbPlaygrounds.get(id) ?? null,
      SaveUpdatedCode: async (id: string, data: unknown) => {
        const pg = dbPlaygrounds.get(id);
        if (!pg) throw new Error("Playground not found");
        pg.templateFile = [{ content: JSON.stringify(data) }];
      },
    },
  });

  try {
    // ------------------------------------------------------------
    // 1. Workflow 1 — Load Error Classification & UTF-8 Byte Limits
    // ------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const usePlaygroundMod = require(path.join(compiledRoot, "modules/playground/hooks/usePlayground.js"));
    const classify = usePlaygroundMod.classifyPlaygroundLoadError as (
      err: unknown,
      status?: number
    ) => string;

    assert.match(classify(new Error("boom"), 401), /session has expired/i);
    assert.match(classify(new Error("boom"), 403), /permission/i);
    assert.match(classify(new Error("boom"), 404), /not found/i);
    assert.match(classify(new Error("Unauthorized")), /session has expired/i);
    assert.match(classify(new Error("Forbidden access")), /permission/i);
    assert.match(classify(new Error("Playground not found")), /not found/i);
    assert.match(classify(new Error("ECONNRESET")), /Failed to load playground data/i);

    // UTF-8 byte budget check for both AI routes (multi-byte emoji exceeds byte limit while .length stays under)
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const completionRoute = require(path.join(compiledRoot, "app/api/code-completion/route.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const aiChatRoute = require(path.join(compiledRoot, "app/api/ai-chat/route.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rateLimitMod = require(path.join(compiledRoot, "lib/ai-server-rate-limit.js"));

    rateLimitMod.serverGroqCooldownTracker.reset?.();
    rateLimitMod.chatUserRequestThrottler.reset?.();
    mockUserId = "user-1";

    // Each "😀" is 2 UTF-16 code units (.length) and 4 UTF-8 bytes
    const completionPayload = JSON.stringify({
      fileContent: "😀".repeat(45_000), // .length ~= 90k (< 160k), UTF-8 bytes ~= 180k (> 160k)
      cursorLine: 0,
      cursorColumn: 0,
      suggestionType: "completion",
    });
    assert.ok(completionPayload.length < 160_000);
    assert.ok(Buffer.byteLength(completionPayload, "utf8") > 160_000);

    const completionRes = await completionRoute.POST({
      headers: new Map(),
      text: async () => completionPayload,
      signal: new AbortController().signal,
    });
    assert.equal(completionRes.status, 413);

    const chatPayload = JSON.stringify({
      playgroundId: "pg-1",
      message: "😀".repeat(50_000), // .length ~= 100k (< 180k), UTF-8 bytes ~= 200k (> 180k)
    });
    assert.ok(chatPayload.length < 180_000);
    assert.ok(Buffer.byteLength(chatPayload, "utf8") > 180_000);

    const chatRes = await aiChatRoute.POST({
      headers: new Map(),
      text: async () => chatPayload,
      signal: new AbortController().signal,
    });
    assert.equal(chatRes.status, 413);

    // ------------------------------------------------------------
    // 2. Workflow 2 — Full Project Lifecycle Across Layers
    // ------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useFileExplorer } = require(path.join(compiledRoot, "modules/playground/hooks/useFileExplorer.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { buildSaveBatchTree } = require(path.join(compiledRoot, "modules/playground/lib/workspace-save.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { duplicateOwnedPlayground } = require(path.join(compiledRoot, "lib/playground-access.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const projectTableState = require(path.join(compiledRoot, "modules/dashboard/lib/project-table-state.js"));

    const pgA = {
      id: "pg-a",
      title: "Project Alpha",
      description: "Primary project",
      template: "REACT",
      userId: "user-1",
      templateFile: [] as Array<{ content: string }>,
    };
    dbPlaygrounds.set(pgA.id, pgA);

    const initialTree = {
      folderName: "Root",
      items: [
        { filename: "package", fileExtension: "json", content: '{"name":"alpha"}' },
        {
          folderName: "src",
          items: [{ filename: "App", fileExtension: "tsx", content: "export default () => 1;" }],
        },
      ],
    };

    const explorer = useFileExplorer.getState();
    explorer.resetExplorer(pgA.id);
    explorer.initializeWorkspace(pgA.id, initialTree);

    const saveTreeToDb = async (tree: unknown) => {
      pgA.templateFile = [{ content: JSON.stringify(tree) }];
    };

    // Create nested folder and file, edit two files, Save All
    await useFileExplorer.getState().handleAddFolder({ folderName: "utils", items: [] }, "src", null, saveTreeToDb);
    await useFileExplorer
      .getState()
      .handleAddFile({ filename: "math", fileExtension: "ts", content: "export const add = (a:number,b:number)=>a+b;" }, "src/utils", undefined, null, saveTreeToDb);

    useFileExplorer.getState().openFile(
      { filename: "App", fileExtension: "tsx", content: "export default () => 1;" },
      "src/App.tsx"
    );
    useFileExplorer.getState().updateFileContent("src/App.tsx", "export default () => 42;");
    useFileExplorer
      .getState()
      .updateFileContent("src/utils/math.ts", "export const add = (a:number,b:number)=>a+b+1;");

    const batch = buildSaveBatchTree(
      useFileExplorer.getState().templateData,
      useFileExplorer.getState().openFiles.filter((f: { hasUnsavedChanges: boolean }) => f.hasUnsavedChanges)
    );
    assert.equal(batch.filesToSync.length, 2);
    await saveTreeToDb(batch.updatedTree);
    useFileExplorer.getState().markFilesSaved(
      pgA.id,
      batch.filesToSync.map((f: { id: string; content: string }) => ({ id: f.id, content: f.content })),
      batch.updatedTree
    );

    // Simulate reload from MongoDB JSON
    const reloaded = usePlaygroundMod.parseSavedTemplateContent(pgA.templateFile[0].content);
    assert.ok(reloaded);
    const srcFolder = reloaded.items.find((i: { folderName?: string }) => i.folderName === "src");
    assert.ok(srcFolder);
    assert.equal(
      srcFolder.items.find((i: { filename?: string }) => i.filename === "App").content,
      "export default () => 42;"
    );

    // Duplicate Project Alpha -> verify independence & dashboard overlay coexistence
    const duplicated = await duplicateOwnedPlayground(pgA.id, "user-1");
    assert.notEqual(duplicated.id, pgA.id);
    const dupRecord = dbPlaygrounds.get(duplicated.id)!;
    assert.ok(dupRecord.templateFile[0]?.content.includes("export default () => 42;"));
    assert.ok(dupRecord.templateFile[0]?.content.includes("a+b+1"));

    // Mutating original doesn't mutate duplicate
    pgA.templateFile[0].content = JSON.stringify({ folderName: "Root", items: [] });
    assert.ok(dupRecord.templateFile[0].content.includes("export default () => 42;"));

    // Concurrent optimistic overlays: star Alpha while deleting Duplicate
    let overlays = projectTableState.createEmptyOverlays();
    overlays = {
      ...overlays,
      stars: { [pgA.id]: { isMarked: true, settled: false } },
      deletes: { [duplicated.id]: { settled: false } },
    };
    const mergedProjects = projectTableState.applyProjectOverlays(
      [
        { ...pgA, Starmark: [{ isMarked: false }] },
        { ...dupRecord, Starmark: [] },
      ],
      overlays
    );
    assert.equal(mergedProjects.length, 1);
    assert.equal(mergedProjects[0].id, pgA.id);
    assert.equal(mergedProjects[0].Starmark[0].isMarked, true);

    // ------------------------------------------------------------
    // 3. Workflow 3 — Project Switch, Runtime Isolation & Queued Reconcile
    // ------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createWebContainerManager } = require(path.join(
      compiledRoot,
      "modules/webcontainers/lib/webcontainer-manager.js"
    ));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createAsyncOperationQueue } = require(path.join(
      compiledRoot,
      "modules/playground/lib/path-utils.js"
    ));

    const fakeWc = createFakeWebContainer();
    const manager = createWebContainerManager({
      boot: async () => fakeWc,
      isBrowserSupported: () => ({ supported: true }),
    });

    const wcInstance = await manager.boot();
    const sessionA = manager.beginProjectSession("pg-a");
    const procA = await wcInstance.spawn("npm", ["run", "dev"]);
    manager.trackProcess(sessionA, procA);
    manager.subscribeSessionEvent(wcInstance, sessionA, "server-ready", () => {});
    assert.equal(wcInstance.getListenerCount("server-ready"), 1);

    await manager.prepareWorkspaceAndMount(wcInstance, {
      playgroundId: "pg-a",
      sessionId: sessionA,
      tree: { "index.js": { file: { contents: "console.log('A');" } } },
    });
    assert.equal(wcInstance.files.get("index.js"), "console.log('A');");

    // Switch to Project B -> kills A's proc, drops A's listener, cleans A's files, keeps unrelated runtime dir
    const sessionB = manager.beginProjectSession("pg-b");
    assert.equal(procA.isKilled(), true);
    assert.equal(wcInstance.getListenerCount("server-ready"), 0);

    await manager.prepareWorkspaceAndMount(wcInstance, {
      playgroundId: "pg-b",
      sessionId: sessionB,
      tree: { "main.js": { file: { contents: "console.log('B');" } } },
    });
    assert.equal(wcInstance.files.has("index.js"), false);
    assert.equal(wcInstance.files.get("main.js"), "console.log('B');");
    assert.equal(wcInstance.dirs.has("unrelated-runtime-dir"), true);

    // Queue recovery & serialized boot reconciliation
    const queue = createAsyncOperationQueue();
    const order: string[] = [];
    useFileExplorer.getState().resetExplorer("pg-b");
    useFileExplorer.getState().initializeWorkspace("pg-b", {
      folderName: "Root",
      items: [{ filename: "main", fileExtension: "js", content: "console.log('B-latest');" }],
    });

    await queue.enqueue(async () => {
      order.push("fail");
      throw new Error("transient save error");
    }).catch(() => {});

    await queue.enqueue(async () => {
      order.push("reconcile");
      const ok = await useFileExplorer.getState().reconcileContainer(wcInstance, "pg-b");
      assert.equal(ok, true);
    });
    assert.deepEqual(order, ["fail", "reconcile"]);
    assert.equal(wcInstance.files.get("main.js"), "console.log('B-latest');");

    // ------------------------------------------------------------
    // 4. Workflow 4 & 5 — Shared Provider Cooldown & Save Shortcut Hygiene
    // ------------------------------------------------------------
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getSaveShortcutAction } = require(path.join(compiledRoot, "modules/playground/lib/editor-config.js"));

    // Provider-wide cooldown blocks /api/ai-chat too without confusing per-user throttle
    rateLimitMod.serverGroqCooldownTracker.recordRateLimit({ retryAfterHeader: "5" });
    dbPlaygrounds.set("pg-owned", {
      id: "pg-owned",
      title: "Owned",
      description: null,
      template: "REACT",
      userId: "user-1",
      templateFile: [],
    });
    const cooledChatRes = await aiChatRoute.POST({
      headers: new Map(),
      text: async () => JSON.stringify({ playgroundId: "pg-owned", message: "hello" }),
      signal: new AbortController().signal,
    });
    assert.equal(cooledChatRes.status, 429);
    const cooledBody = await cooledChatRes.json();
    assert.equal(cooledBody.code, "RATE_LIMITED");
    rateLimitMod.serverGroqCooldownTracker.reset?.();

    // Per-user throttle blocks user-1 but NOT user-2
    for (let i = 0; i < 15; i += 1) {
      assert.equal(rateLimitMod.chatUserRequestThrottler.checkAndRecord("user-1").allowed, true);
    }
    assert.equal(rateLimitMod.chatUserRequestThrottler.checkAndRecord("user-1").allowed, false);
    assert.equal(rateLimitMod.chatUserRequestThrottler.checkAndRecord("user-2").allowed, true);

    // Save shortcut allowed when non-modal chat is excluded (false), suppressed for real modal (true)
    assert.deepEqual(
      getSaveShortcutAction({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: "s" }, false),
      { preventDefault: true, action: "save" }
    );
    assert.deepEqual(
      getSaveShortcutAction({ ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: "s" }, true),
      { preventDefault: true, action: null }
    );

    // ------------------------------------------------------------
    // 5. Structural Regression Guards for Task 1.9 Fixes
    // ------------------------------------------------------------
    const pageSrc = fs.readFileSync(path.join(repoRoot, "app/playground/[id]/page.tsx"), "utf8");
    assert.equal(/<TooltipTrigger>\s*<Button/.test(pageSrc), false, "Nested TooltipTrigger > Button found");
    assert.equal(/<DropdownMenuTrigger>\s*<Button/.test(pageSrc), false, "Nested DropdownMenuTrigger > Button found");
    assert.equal(pageSrc.includes("lastSyncedContent"), false, "Dead lastSyncedContent ref should be removed");
    assert.equal(pageSrc.includes('data-non-modal="true"'), true, "Save shortcut must skip non-modal sheet");
    assert.equal(pageSrc.includes("onReconcileAfterMount"), true, "Boot reconcile must route through queue");

    const sheetSrc = fs.readFileSync(path.join(repoRoot, "components/ui/sheet.tsx"), "utf8");
    assert.equal(sheetSrc.includes("showOverlay"), true);

    const chatSrc = fs.readFileSync(
      path.join(repoRoot, "modules/playground/components/ai-chat-sidepanel.tsx"),
      "utf8"
    );
    assert.equal(chatSrc.includes("modal={false}"), true);
    assert.equal(chatSrc.includes("showOverlay={false}"), true);
    assert.equal(chatSrc.includes('data-non-modal="true"'), true);

    const terminalSrc = fs.readFileSync(
      path.join(repoRoot, "modules/webcontainers/components/terminal.tsx"),
      "utf8"
    );
    assert.equal(terminalSrc.includes("commandHistory.current = [];"), true);
    assert.equal(terminalSrc.includes("historyIndex.current = -1;"), true);

    const addNewSrc = fs.readFileSync(
      path.join(repoRoot, "modules/dashboard/components/add-new.tsx"),
      "utf8"
    );
    assert.equal(addNewSrc.includes("if (!res?.id)"), true);

    const previewSrc = fs.readFileSync(
      path.join(repoRoot, "modules/webcontainers/components/webcontainer-preview.tsx"),
      "utf8"
    );
    assert.equal(previewSrc.includes('mode !== "restart-server"'), false);

    console.log("ALL TASK 1.9 INTEGRATION & REGRESSION TESTS PASSED");
  } finally {
    restore();
  }
}
