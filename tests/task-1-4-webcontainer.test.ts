import assert from "node:assert/strict";
import fs from "node:fs";
import Module from "node:module";
import path from "node:path";
import type { FileSystemTree } from "@webcontainer/api";
import type { TemplateFolder } from "@/modules/playground/lib/path-to-json";

interface MockToast {
  title: string;
  type: string;
}

interface ControlledProcess {
  cmd: string;
  args: string[];
  killed: boolean;
  pushOutput: (chunk: string) => void;
  finish: (exitCode: number) => void;
  kill: () => void;
  exit: Promise<number>;
  output: ReadableStream<string>;
}

function createControlledProcess(cmd: string, args: string[]): ControlledProcess {
  let resolveExit!: (code: number) => void;
  let controller!: ReadableStreamDefaultController<string>;
  let closed = false;

  const exit = new Promise<number>((resolve) => {
    resolveExit = resolve;
  });

  const output = new ReadableStream<string>({
    start(ctrl) {
      controller = ctrl;
    },
  });

  const proc: ControlledProcess = {
    cmd,
    args,
    killed: false,
    exit,
    output,
    pushOutput(chunk: string) {
      if (!closed) {
        try {
          controller.enqueue(chunk);
        } catch {
          // stream already closed
        }
      }
    },
    finish(code: number) {
      if (!closed) {
        closed = true;
        try {
          controller.close();
        } catch {
          // ignore
        }
        resolveExit(code);
      }
    },
    kill() {
      if (!proc.killed) {
        proc.killed = true;
        proc.finish(143);
      }
    },
  };

  return proc;
}

function createMockRuntime(options?: {
  onBeforeMount?: () => Promise<void>;
}) {
  // Root entries map (preserves unrelated runtime files separately from workspace files)
  const files = new Map<string, string>();
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const spawned: ControlledProcess[] = [];
  let tornDown = false;
  let spawnHandler: ((cmd: string, args: string[]) => ControlledProcess | Promise<ControlledProcess>) | null = null;

  const writeTreeEntries = (tree: Record<string, unknown>, prefix = "") => {
    for (const [key, node] of Object.entries(tree)) {
      const fullPath = prefix ? `${prefix}/${key}` : key;
      if (node && typeof node === "object" && "directory" in node) {
        writeTreeEntries((node as { directory: Record<string, unknown> }).directory, fullPath);
      } else if (node && typeof node === "object" && "file" in node) {
        files.set(fullPath, (node as { file: { contents: string } }).file.contents);
      }
    }
  };

  const runtime = {
    files,
    spawned,
    get isTornDown() {
      return tornDown;
    },
    setSpawnHandler(
      fn: (cmd: string, args: string[]) => ControlledProcess | Promise<ControlledProcess>
    ) {
      spawnHandler = fn;
    },
    emit(event: string, ...args: unknown[]) {
      for (const listener of Array.from(listeners.get(event) ?? [])) {
        listener(...args);
      }
    },
    getListenerCount(event: string) {
      return listeners.get(event)?.size ?? 0;
    },
    fs: {
      readdir: async (dirPath: string) => {
        const normalized = dirPath.replace(/^\/+/, "");
        const prefix = normalized ? `${normalized}/` : "";
        const children = new Set<string>();
        for (const key of files.keys()) {
          if (key.startsWith(prefix)) {
            const rest = key.slice(prefix.length);
            const top = rest.split("/")[0];
            if (top) children.add(top);
          }
        }
        return Array.from(children);
      },
      rm: async (targetPath: string) => {
        const clean = targetPath.replace(/^\/+/, "");
        files.delete(clean);
        for (const key of Array.from(files.keys())) {
          if (key.startsWith(`${clean}/`)) {
            files.delete(key);
          }
        }
      },
      mkdir: async (dirPath: string) => dirPath,
      writeFile: async (filePath: string, data: string | Uint8Array) => {
        files.set(
          filePath.replace(/^\/+/, ""),
          typeof data === "string" ? data : Buffer.from(data).toString("utf8")
        );
      },
      readFile: async (filePath: string) => {
        const clean = filePath.replace(/^\/+/, "");
        if (!files.has(clean)) throw new Error(`ENOENT: ${clean}`);
        return files.get(clean)!;
      },
    },
    mount: async (tree: FileSystemTree) => {
      if (options?.onBeforeMount) {
        await options.onBeforeMount();
      }
      writeTreeEntries(tree as unknown as Record<string, unknown>);
    },
    spawn: async (cmd: string, args: string[]) => {
      const proc = spawnHandler ? await spawnHandler(cmd, args) : createControlledProcess(cmd, args);
      spawned.push(proc);
      return proc;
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
      tornDown = true;
      for (const proc of spawned) {
        proc.kill();
      }
      listeners.clear();
    },
  };

  return runtime;
}

function setupTask14Mocks(compiledRoot: string) {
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

export async function runTask14WebContainerTests(compiledRoot: string) {
  const { restore } = setupTask14Mocks(compiledRoot);

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const managerMod = require(path.join(compiledRoot, "modules/webcontainers/lib/webcontainer-manager.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const runnerMod = require(path.join(compiledRoot, "modules/webcontainers/lib/preview-runner.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { transformToWebContainerFormat } = require(path.join(compiledRoot, "modules/webcontainers/hooks/transformer.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { useFileExplorer } = require(path.join(compiledRoot, "modules/playground/hooks/useFileExplorer.js"));

    // ------------------------------------------------------------
    // 1. Concurrent Boot Deduplication, Consumer Tracking & Failure Recovery
    // ------------------------------------------------------------
    {
      let bootCalls = 0;
      let failFirstBoot = true;
      const runtime = createMockRuntime();

      const manager = managerMod.createWebContainerManager({
        isBrowserSupported: () => ({ supported: true }),
        boot: async () => {
          bootCalls += 1;
          await new Promise((r) => setTimeout(r, 15));
          if (failFirstBoot) {
            failFirstBoot = false;
            throw new Error("Simulated boot failure");
          }
          return runtime;
        },
      });

      // Boot failure leaves bootPromise clear so recovery works
      await assert.rejects(() => manager.boot(), /Simulated boot failure/);
      assert.equal(bootCalls, 1);

      // Simultaneous concurrent boots (StrictMode / multiple consumers) share 1 boot call
      manager.acquireConsumer("c1");
      manager.acquireConsumer("c2");
      const [i1, i2, i3] = await Promise.all([manager.boot(), manager.boot(), manager.boot()]);
      assert.equal(bootCalls, 2);
      assert.equal(i1, runtime);
      assert.equal(i2, runtime);
      assert.equal(i3, runtime);

      // Unmounting consumer c1 while c2 stays active does NOT teardown shared runtime
      manager.releaseConsumer("c1");
      assert.equal(manager.getConsumerCount(), 1);
      assert.equal(runtime.isTornDown, false);

      // Even releasing last consumer does not teardown automatically; only explicit teardownRuntime does
      manager.releaseConsumer("c2");
      assert.equal(runtime.isTornDown, false);

      await manager.teardownRuntime();
      assert.equal(runtime.isTornDown, true);
    }

    // ------------------------------------------------------------
    // 2. transformer.ts Extensionless, Dotfiles & Multi-dot Names
    // ------------------------------------------------------------
    {
      const tree = transformToWebContainerFormat({
        folderName: "Root",
        items: [
          { filename: "Dockerfile", fileExtension: "", content: "FROM node:20" },
          { filename: "", fileExtension: "env", content: "PORT=3000" },
          { filename: "app.config", fileExtension: "ts", content: "export default {};" },
          {
            folderName: "src",
            items: [{ filename: "Makefile", fileExtension: "", content: "all:" }],
          },
        ],
      });

      assert.equal(tree["undefined"], undefined);
      assert.equal(tree["Dockerfile"].file.contents, "FROM node:20");
      assert.equal(tree[".env"].file.contents, "PORT=3000");
      assert.equal(tree["app.config.ts"].file.contents, "export default {};");
      assert.equal(tree["src"].directory["Makefile"].file.contents, "all:");
    }

    // ------------------------------------------------------------
    // 3. Safe FS Isolation + Project Switch During Install & Dev Server
    // ------------------------------------------------------------
    {
      const runtime = createMockRuntime();
      // Non-workspace system runtime file that MUST NOT be deleted
      runtime.files.set(".webcontainer-sys/cache.bin", "system-data");

      const manager = managerMod.createWebContainerManager({
        isBrowserSupported: () => ({ supported: true }),
        boot: async () => runtime,
      });
      await manager.boot();

      // Pre-load Project A with long-running install process
      const treeA: TemplateFolder = {
        folderName: "Root",
        items: [
          { filename: "package", fileExtension: "json", content: '{"name":"app-a"}' },
          { folderName: "src", items: [{ filename: "a", fileExtension: "ts", content: "A" }] },
        ],
      };

      const procsA: ControlledProcess[] = [];
      runtime.setSpawnHandler((cmd, args) => {
        const proc = createControlledProcess(cmd, args);
        procsA.push(proc);
        return proc;
      });

      const sessionA = manager.beginProjectSession("pg-a");
      const logsA: string[] = [];
      const logsB: string[] = [];
      const urlsB: string[] = [];
      const errorsA: string[] = [];

      const activeProcsA = new Set();
      const activeUnsubsA = new Set();

      const setupAPromise = runnerMod.executePreviewSetup({
        manager,
        instance: runtime,
        playgroundId: "pg-a",
        sessionId: sessionA,
        mode: "full",
        activeProcesses: activeProcsA,
        activeUnsubscribers: activeUnsubsA,
        getLatestTemplateData: () => treeA,
        onStepChange: () => {},
        onTerminalOutput: (data: string, sid: number) => {
          if (manager.isSessionActive(sid)) logsA.push(data);
        },
        onServerReady: () => {},
        onError: (msg: string) => errorsA.push(msg),
      });

      // Wait until Project A reaches `npm install`
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(procsA.length, 1);
      assert.equal(procsA[0].cmd, "npm");
      assert.deepEqual(procsA[0].args, ["install"]);

      // Simulate node_modules & package-lock written by Project A
      runtime.files.set("node_modules/a-dep/index.js", "module.exports = 1;");
      runtime.files.set("package-lock.json", "{}");

      // Switch to Project B while Project A's npm install is still running
      const sessionB = manager.beginProjectSession("pg-b");
      assert.equal(procsA[0].killed, true); // Project A install process terminated
      // Late terminal output from Project A must NOT reach Project B
      procsA[0].pushOutput("LATE STALE A LOG");
      await setupAPromise;
      assert.equal(errorsA.length, 0); // Intentional kill during switch is NOT an error

      const treeB: TemplateFolder = {
        folderName: "Root",
        items: [
          { filename: "package", fileExtension: "json", content: '{"name":"app-b"}' },
          { folderName: "src", items: [{ filename: "b", fileExtension: "ts", content: "B" }] },
        ],
      };

      const procsB: ControlledProcess[] = [];
      runtime.setSpawnHandler((cmd, args) => {
        const proc = createControlledProcess(cmd, args);
        procsB.push(proc);
        if (cmd === "npm" && args[0] === "install") {
          setTimeout(() => {
            runtime.files.set("node_modules/b-dep/index.js", "module.exports = 2;");
            proc.finish(0);
          }, 5);
        }
        return proc;
      });

      const activeProcsB = new Set();
      const activeUnsubsB = new Set();

      await runnerMod.executePreviewSetup({
        manager,
        instance: runtime,
        playgroundId: "pg-b",
        sessionId: sessionB,
        mode: "full",
        activeProcesses: activeProcsB,
        activeUnsubscribers: activeUnsubsB,
        getLatestTemplateData: () => treeB,
        onStepChange: () => {},
        onTerminalOutput: (data: string, sid: number) => {
          if (manager.isSessionActive(sid)) logsB.push(data);
        },
        onServerReady: (url: string) => urlsB.push(url),
        onError: (msg: string) => {
          throw new Error(`Unexpected B error: ${msg}`);
        },
      });

      // Verify Project A files & old node_modules cleared, .webcontainer-sys preserved, Project B mounted
      assert.equal(runtime.files.get(".webcontainer-sys/cache.bin"), "system-data");
      assert.equal(runtime.files.has("src/a.ts"), false);
      assert.equal(runtime.files.has("node_modules/a-dep/index.js"), false);
      assert.equal(runtime.files.get("src/b.ts"), "B");
      assert.equal(logsB.some((l) => l.includes("LATE STALE A LOG")), false);

      // Emit server-ready for B; then test switching B -> C kills dev server & unsubscribes listener
      runtime.emit("server-ready", 3000, "https://b.local");
      assert.deepEqual(urlsB, ["https://b.local"]);
      const devProcB = procsB.find((p) => p.args[0] === "run");
      assert.ok(devProcB && !devProcB.killed);

      const sessionC = manager.beginProjectSession("pg-c");
      assert.equal(devProcB.killed, true);
      assert.equal(runtime.getListenerCount("server-ready"), 0);

      // Stale server-ready after switch must NOT touch B or C
      runtime.emit("server-ready", 3000, "https://stale-b.local");
      assert.deepEqual(urlsB, ["https://b.local"]);
      assert.ok(sessionC > sessionB);
    }

    // ------------------------------------------------------------
    // 4. Repeated Restart Preserves node_modules & Recovers From Crash
    // ------------------------------------------------------------
    {
      const runtime = createMockRuntime();
      const manager = managerMod.createWebContainerManager({
        isBrowserSupported: () => ({ supported: true }),
        boot: async () => runtime,
      });
      await manager.boot();

      const tree: TemplateFolder = {
        folderName: "Root",
        items: [{ filename: "package", fileExtension: "json", content: '{"name":"app"}' }],
      };
      const session = manager.beginProjectSession("pg-restart");
      const devProcs: ControlledProcess[] = [];
      let installRuns = 0;

      runtime.setSpawnHandler((cmd, args) => {
        const proc = createControlledProcess(cmd, args);
        if (cmd === "npm" && args[0] === "install") {
          installRuns += 1;
          runtime.files.set("node_modules/react/index.js", "ok");
          setTimeout(() => proc.finish(0), 5);
        } else {
          devProcs.push(proc);
        }
        return proc;
      });

      const activeProcs = new Set();
      const activeUnsubs = new Set();
      const errors: string[] = [];
      const readyUrls: string[] = [];

      await runnerMod.executePreviewSetup({
        manager,
        instance: runtime,
        playgroundId: "pg-restart",
        sessionId: session,
        mode: "full",
        activeProcesses: activeProcs,
        activeUnsubscribers: activeUnsubs,
        getLatestTemplateData: () => tree,
        onStepChange: () => {},
        onTerminalOutput: () => {},
        onServerReady: (url: string) => readyUrls.push(url),
        onError: (msg: string) => errors.push(msg),
      });

      assert.equal(installRuns, 1);
      assert.equal(devProcs.length, 1);

      // Simulate unexpected crash of dev server
      devProcs[0].finish(1);
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(errors.length, 1);
      assert.match(errors[0], /exit code 1/);

      // Restart Dev Server preserves node_modules and kills old process cleanly before spawning replacement
      await runnerMod.executePreviewSetup({
        manager,
        instance: runtime,
        playgroundId: "pg-restart",
        sessionId: session,
        mode: "restart-server",
        activeProcesses: activeProcs,
        activeUnsubscribers: activeUnsubs,
        getLatestTemplateData: () => tree,
        onStepChange: () => {},
        onTerminalOutput: () => {},
        onServerReady: (url: string) => readyUrls.push(url),
        onError: (msg: string) => errors.push(msg),
      });

      assert.equal(installRuns, 1); // node_modules intentionally preserved!
      assert.equal(devProcs.length, 2);
      assert.equal(runtime.files.get("node_modules/react/index.js"), "ok");

      // Repeated Restart click WHILE dev server #2 is actively running MUST kill #2 cleanly
      await runnerMod.executePreviewSetup({
        manager,
        instance: runtime,
        playgroundId: "pg-restart",
        sessionId: session,
        mode: "restart-server",
        activeProcesses: activeProcs,
        activeUnsubscribers: activeUnsubs,
        getLatestTemplateData: () => tree,
        onStepChange: () => {},
        onTerminalOutput: () => {},
        onServerReady: (url: string) => readyUrls.push(url),
        onError: (msg: string) => errors.push(msg),
      });

      assert.equal(devProcs.length, 3);
      assert.equal(devProcs[1].killed, true);
      // Intentional kill on #2 during restart must NOT trigger another crash error
      assert.equal(errors.length, 1);

      runtime.emit("server-ready", 5173, "https://recovered.local");
      assert.deepEqual(readyUrls, ["https://recovered.local"]);
    }

    // ------------------------------------------------------------
    // 5. Boot Completion Racing With Mid-Boot File Create/Rename/Delete
    // ------------------------------------------------------------
    {
      let triggeredMidBootEdit = false;
      const runtime = createMockRuntime({
        onBeforeMount: async () => {
          if (!triggeredMidBootEdit) {
            triggeredMidBootEdit = true;
            // Simulate user renaming & creating files in Zustand/DB while mount is paused mid-boot
            await useFileExplorer.getState().handleRenameFile(
              { filename: "old", fileExtension: "ts", content: "v1" },
              "renamed",
              "ts",
              "",
              async () => {},
              null
            );
            await useFileExplorer.getState().handleAddFile(
              { filename: "Dockerfile", fileExtension: "", content: "FROM node:20" },
              "",
              undefined,
              null,
              async () => {}
            );
          }
        },
      });

      runtime.setSpawnHandler((cmd, args) => {
        const proc = createControlledProcess(cmd, args);
        if (cmd === "npm" && args[0] === "install") {
          runtime.files.set("node_modules/dep/index.js", "ok");
          setTimeout(() => proc.finish(0), 5);
        }
        return proc;
      });

      const initialTree: TemplateFolder = {
        folderName: "Root",
        items: [
          { filename: "package", fileExtension: "json", content: '{"name":"race"}' },
          { filename: "old", fileExtension: "ts", content: "v1" },
        ],
      };

      useFileExplorer.getState().resetExplorer("pg-race");
      useFileExplorer.getState().initializeWorkspace("pg-race", initialTree);

      const manager = managerMod.createWebContainerManager({
        isBrowserSupported: () => ({ supported: true }),
        boot: async () => runtime,
      });
      await manager.boot();
      const session = manager.beginProjectSession("pg-race");

      await runnerMod.executePreviewSetup({
        manager,
        instance: runtime,
        playgroundId: "pg-race",
        sessionId: session,
        mode: "full",
        activeProcesses: new Set(),
        activeUnsubscribers: new Set(),
        getLatestTemplateData: () => useFileExplorer.getState().templateData,
        onReconcileAfterMount: async () => {
          await useFileExplorer.getState().reconcileContainer(runtime, "pg-race");
        },
        onStepChange: () => {},
        onTerminalOutput: () => {},
        onServerReady: () => {},
        onError: (msg: string) => {
          throw new Error(msg);
        },
      });

      assert.equal(runtime.files.has("old.ts"), false);
      assert.equal(runtime.files.get("renamed.ts"), "v1");
      assert.equal(runtime.files.get("Dockerfile"), "FROM node:20");
    }

    // ------------------------------------------------------------
    // 6. Structural Verification for Terminal & Persistent Preview Hide/Show
    // ------------------------------------------------------------
    {
      const actualRoot = "d:/vibe-code-editor";

      const terminalSrc = fs.readFileSync(
        path.join(actualRoot, "modules/webcontainers/components/terminal.tsx"),
        "utf8"
      );
      const previewSrc = fs.readFileSync(
        path.join(actualRoot, "modules/webcontainers/components/webcontainer-preview.tsx"),
        "utf8"
      );
      const pageSrc = fs.readFileSync(
        path.join(actualRoot, "app/playground/[id]/page.tsx"),
        "utf8"
      );

      // Theme effect updates options.theme without creating `new Terminal`
      assert.match(terminalSrc, /term\.current\.options\.theme\s*=\s*TERMINAL_THEMES\[theme\]/);
      assert.match(terminalSrc, /fitTerminal:\s*\(\)\s*=>/);
      // Single persistent TerminalComponent lives in MainPlaygroundPage bottom panel (0 in WebContainerPreview)
      assert.equal(previewSrc.match(/<TerminalComponent/g)?.length ?? 0, 0);
      assert.equal(pageSrc.match(/<TerminalComponent/g)?.length, 1);
      // MainPlaygroundPage uses collapsible ResizablePanel instead of `{isPreviewVisible && ...}` unmount
      assert.match(pageSrc, /usePanelRef/);
      assert.equal(/\{isPreviewVisible\s*&&\s*\(/.test(pageSrc), false);
    }

    console.log("ALL TASK 1.4 WEBCONTAINER RELIABILITY TESTS PASSED");
  } finally {
    restore();
  }
}
