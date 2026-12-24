import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const repoRoot = process.cwd();
const outDir = path.join(os.tmpdir(), "vibe-code-editor-tests");
const tscBin = path.join(repoRoot, "node_modules", "typescript", "bin", "tsc");

const SUITES = [
  {
    name: "Task 1.1 — Auth & Ownership",
    file: "tests/task-1-1-auth-ownership.test.js",
    exportName: "runTask11SecurityTests",
  },
  {
    name: "Task 1.2 — State & Persistence",
    file: "tests/task-1-2-state-persistence.test.js",
    exportName: "runTask12StatePersistenceTests",
  },
  {
    name: "Task 1.3 — File & Folder Management",
    file: "tests/task-1-3-file-folder.test.js",
    exportName: "runTask13FileFolderTests",
  },
  {
    name: "Task 1.4 — WebContainer Reliability",
    file: "tests/task-1-4-webcontainer.test.js",
    exportName: "runTask14WebContainerTests",
  },
  {
    name: "Task 1.5 — AI Autocomplete",
    file: "tests/task-1-5-ai-autocomplete.test.js",
    exportName: "runTask15AIAutocompleteTests",
  },
  {
    name: "Task 1.6 — Monaco & Auth Optimization",
    file: "tests/task-1-6-monaco-auth.test.js",
    exportName: "runTask16MonacoAuthTests",
  },
  {
    name: "Task 1.7 — AI Chat & Streaming",
    file: "tests/task-1-7-ai-chat.test.js",
    exportName: "runTask17AIChatTests",
  },
  {
    name: "Task 1.8 — Dashboard & Terminal",
    file: "tests/task-1-8-dashboard-terminal.test.js",
    exportName: "runTask18DashboardTerminalTests",
  },
  {
    name: "Task 1.9 — Cross-Layer Integration",
    file: "tests/task-1-9-integration.test.js",
    exportName: "runTask19IntegrationTests",
  },
];

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  console.log("Compiling test suites...");
  execFileSync(
    process.execPath,
    [tscBin, "-p", path.join(repoRoot, "tsconfig.tests.json"), "--outDir", outDir],
    { stdio: "inherit", cwd: repoRoot }
  );

  // Set up Node module-resolution shim for `@/*` compiled under outDir
  // and bare package imports resolved from repoRoot/node_modules.
  const Module = require("node:module");
  const repoNodeModules = path.join(repoRoot, "node_modules");
  const originalNodeModulePaths = Module._nodeModulePaths;
  Module._nodeModulePaths = function (from) {
    const paths = originalNodeModulePaths.call(this, from);
    if (!paths.includes(repoNodeModules)) {
      paths.push(repoNodeModules);
    }
    return paths;
  };
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (typeof request === "string" && request.startsWith("@/")) {
      const target = path.join(outDir, request.slice(2));
      return originalLoad.call(this, target, parent, isMain);
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  let passed = 0;
  for (const suite of SUITES) {
    const suitePath = path.join(outDir, suite.file);
    if (!fs.existsSync(suitePath)) {
      throw new Error(`Missing compiled suite: ${suitePath}`);
    }
    console.log(`\nRunning ${suite.name}...`);
    const mod = require(suitePath);
    const runner = mod[suite.exportName];
    if (typeof runner !== "function") {
      throw new Error(`Export "${suite.exportName}" not found in ${suite.file}`);
    }
    await runner(outDir);
    passed += 1;
  }

  console.log(`\n✓ ${passed}/${SUITES.length} test suites passed.`);
}

main()
  .catch((error) => {
    console.error("\n✗ Test suite execution failed:", error);
    process.exitCode = 1;
  })
  .finally(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });
