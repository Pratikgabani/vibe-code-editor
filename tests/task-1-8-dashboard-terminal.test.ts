import assert from "node:assert/strict";
import path from "node:path";

export async function runTask18DashboardTerminalTests(compiledRoot: string) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const projectState = require(path.join(
    compiledRoot,
    "modules/dashboard/lib/project-table-state.js"
  ));
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const terminalUtils = require(path.join(
    compiledRoot,
    "modules/webcontainers/lib/terminal-utils.js"
  ));

  // ------------------------------------------------------------
  // 1. Dashboard Per-Item Optimistic Overlays & Concurrent Rollback
  // ------------------------------------------------------------
  {
    const baseProjects = [
      {
        id: "p1",
        title: "Alpha",
        description: "First",
        template: "REACT",
        userId: "u1",
        createdAt: new Date("2026-01-01"),
        updatedAt: new Date("2026-01-01"),
        user: {
          id: "u1",
          name: "Ada",
          email: "ada@example.com",
          image: null,
          role: "USER",
          createdAt: new Date("2026-01-01"),
          updatedAt: new Date("2026-01-01"),
        },
        Starmark: [{ isMarked: false }],
      },
      {
        id: "p2",
        title: "Beta",
        description: "Second",
        template: "NEXTJS",
        userId: "u1",
        createdAt: new Date("2026-01-02"),
        updatedAt: new Date("2026-01-02"),
        user: {
          id: "u1",
          name: "Ada",
          email: "ada@example.com",
          image: null,
          role: "USER",
          createdAt: new Date("2026-01-01"),
          updatedAt: new Date("2026-01-01"),
        },
        Starmark: [{ isMarked: true }],
      },
    ];

    let overlays = projectState.createEmptyOverlays();
    // Concurrent mutations: star p1, edit p1, delete p2
    overlays = {
      ...overlays,
      stars: { p1: { isMarked: true, settled: false } },
      edits: { p1: { title: "Alpha v2", description: "Updated", settled: true } },
      deletes: { p2: { settled: false } },
    };

    const optimisticView = projectState.applyProjectOverlays(baseProjects, overlays);
    assert.equal(optimisticView.length, 1);
    assert.equal(optimisticView[0].id, "p1");
    assert.equal(optimisticView[0].title, "Alpha v2");
    assert.equal(optimisticView[0].Starmark[0].isMarked, true);

    // If p1's star mutation fails, rolling back p1 star must NOT undo p2's pending delete or p1's edit
    overlays = projectState.removeOverlayKey(overlays, "stars", "p1");
    const afterStarRollback = projectState.applyProjectOverlays(baseProjects, overlays);
    assert.equal(afterStarRollback.length, 1);
    assert.equal(afterStarRollback[0].title, "Alpha v2");
    assert.equal(afterStarRollback[0].Starmark[0].isMarked, false);

    // When a fresh server snapshot arrives, settled entries prune while in-flight entries remain
    const pruned = projectState.pruneSettledOverlays(overlays);
    assert.equal(Object.keys(pruned.edits).length, 0);
    assert.equal(Object.keys(pruned.deletes).length, 1);

    // Duplicate overlay is deduplicated once server snapshot includes the duplicated ID
    const dupProject = { ...baseProjects[0], id: "p3", title: "Alpha (copy)" };
    const withDup = {
      ...projectState.createEmptyOverlays(),
      duplicates: { p3: { project: dupProject, settled: true } },
    };
    assert.equal(projectState.applyProjectOverlays(baseProjects, withDup).length, 3);
    assert.equal(
      projectState.applyProjectOverlays([...baseProjects, dupProject], withDup).length,
      3
    );
  }

  // ------------------------------------------------------------
  // 2. Terminal Quoted Argument Parser
  // ------------------------------------------------------------
  {
    assert.deepEqual(terminalUtils.parseTerminalCommandLine('mkdir "my project"'), {
      ok: true,
      args: ["mkdir", "my project"],
    });
    assert.deepEqual(terminalUtils.parseTerminalCommandLine("cd 'src/my components'"), {
      ok: true,
      args: ["cd", "src/my components"],
    });
    assert.deepEqual(terminalUtils.parseTerminalCommandLine('echo key="hello world" end'), {
      ok: true,
      args: ["echo", "key=hello world", "end"],
    });
    assert.deepEqual(terminalUtils.parseTerminalCommandLine("ls my\\ folder"), {
      ok: true,
      args: ["ls", "my folder"],
    });

    // Unclosed quotes & trailing escape fail explicitly instead of corrupting args
    const unclosedDouble = terminalUtils.parseTerminalCommandLine('mkdir "my project');
    assert.equal(unclosedDouble.ok, false);
    const unclosedSingle = terminalUtils.parseTerminalCommandLine("cd 'src/app");
    assert.equal(unclosedSingle.ok, false);
    const trailingEscape = terminalUtils.parseTerminalCommandLine("echo hi\\");
    assert.equal(trailingEscape.ok, false);
  }

  // ------------------------------------------------------------
  // 3. Terminal `cd` Path Resolution & Workspace Root Clamping
  // ------------------------------------------------------------
  {
    assert.equal(terminalUtils.resolveTerminalPath("/", "src"), "/src");
    assert.equal(terminalUtils.resolveTerminalPath("/src", "components"), "/src/components");
    assert.equal(terminalUtils.resolveTerminalPath("/src/components", "."), "/src/components");
    assert.equal(terminalUtils.resolveTerminalPath("/src/components", ".."), "/src");
    assert.equal(terminalUtils.resolveTerminalPath("/src", "/"), "/");
    assert.equal(terminalUtils.resolveTerminalPath("/", undefined), "/");
    // Clamps `..` strictly at workspace root `/` (never produces negative or host paths)
    assert.equal(terminalUtils.resolveTerminalPath("/src", "../../../.."), "/");
    assert.equal(terminalUtils.resolveTerminalPath("/src", "../../../../etc"), "/etc");
    assert.equal(terminalUtils.toWebContainerRelativePath("/etc"), "etc");
    assert.equal(terminalUtils.resolveTerminalPath("/src", "my folder/sub"), "/src/my folder/sub");

    assert.equal(terminalUtils.toWebContainerRelativePath("/"), ".");
    assert.equal(
      terminalUtils.toWebContainerRelativePath("/src/components"),
      "src/components"
    );
    assert.equal(terminalUtils.formatTerminalPrompt("/"), "$ ");
    assert.equal(
      terminalUtils.formatTerminalPrompt("/src/components"),
      "src/components $ "
    );
  }

  // ------------------------------------------------------------
  // 4. Terminal Line Editing (Left/Right/Home/End/Backspace/Delete)
  // ------------------------------------------------------------
  {
    // Move left from end
    const left1 = terminalUtils.applyTerminalLineEdit("echo hi", 7, "\u001b[D");
    assert.deepEqual(left1, { handled: true, line: "echo hi", cursor: 6 });

    // Move right clamped at end
    const rightEnd = terminalUtils.applyTerminalLineEdit("echo hi", 7, "\u001b[C");
    assert.deepEqual(rightEnd, { handled: true, line: "echo hi", cursor: 7 });

    // Home / End
    assert.deepEqual(terminalUtils.applyTerminalLineEdit("echo hi", 4, "\u001b[H"), {
      handled: true,
      line: "echo hi",
      cursor: 0,
    });
    assert.deepEqual(terminalUtils.applyTerminalLineEdit("echo hi", 2, "\u001b[F"), {
      handled: true,
      line: "echo hi",
      cursor: 7,
    });

    // Mid-line insert
    assert.deepEqual(terminalUtils.applyTerminalLineEdit("ec hi", 2, "ho"), {
      handled: true,
      line: "echo hi",
      cursor: 4,
    });

    // Mid-line Backspace and Delete
    assert.deepEqual(terminalUtils.applyTerminalLineEdit("echo hi", 4, "\u007F"), {
      handled: true,
      line: "ech hi",
      cursor: 3,
    });
    assert.deepEqual(terminalUtils.applyTerminalLineEdit("echo hi", 4, "\u001b[3~"), {
      handled: true,
      line: "echohi",
      cursor: 4,
    });
    // Backspace at cursor 0 does nothing
    assert.deepEqual(terminalUtils.applyTerminalLineEdit("echo hi", 0, "\u007F"), {
      handled: true,
      line: "echo hi",
      cursor: 0,
    });

    // Help text distinguishes built-in vs delegated commands
    const helpLines = terminalUtils.buildTerminalHelpLines();
    assert.ok(helpLines.some((l: string) => l.includes("cd [dir]")));
    assert.ok(helpLines.some((l: string) => l.includes("pwd")));
    assert.ok(helpLines.some((l: string) => l.includes("Delegated WebContainer commands")));
  }

  // 5. Dashboard Filters, Sorting, Stats & Framework Metadata
  // ------------------------------------------------------------
  {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const filters = require(path.join(
      compiledRoot,
      "modules/dashboard/lib/dashboard-filters.js"
    ));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const frameworkMeta = require(path.join(
      compiledRoot,
      "modules/dashboard/lib/framework-meta.js"
    ));

    const nowMs = new Date("2026-12-24T12:00:00.000Z").getTime();
    const user = {
      id: "u1",
      name: "Ada",
      email: "ada@example.com",
      image: null,
      role: "USER",
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-01"),
    };
    const items = [
      {
        id: "a",
        title: "Zebra API",
        description: "Fast hono service",
        template: "HONO",
        userId: "u1",
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
        updatedAt: new Date("2026-12-23T00:00:00.000Z"),
        user,
        Starmark: [{ isMarked: true }],
      },
      {
        id: "b",
        title: "Alpha Web",
        description: "React landing page",
        template: "REACT",
        userId: "u1",
        createdAt: new Date("2026-12-20T00:00:00.000Z"),
        updatedAt: new Date("2026-12-10T00:00:00.000Z"),
        user,
        Starmark: [{ isMarked: false }],
      },
      {
        id: "c",
        title: "Middle Next",
        description: "Next app router",
        template: "NEXTJS",
        userId: "u1",
        createdAt: new Date("2026-12-15T00:00:00.000Z"),
        updatedAt: new Date("2026-12-24T00:00:00.000Z"),
        user,
        Starmark: [{ isMarked: true }],
      },
    ];

    assert.deepEqual(
      filters.sortProjectsByUpdatedDesc(items).map((p: { id: string }) => p.id),
      ["c", "a", "b"]
    );
    assert.deepEqual(filters.computeDashboardStats(items, nowMs), {
      total: 3,
      starred: 2,
      modifiedLast7Days: 2,
    });
    assert.deepEqual(filters.getAvailableTemplates(items), ["HONO", "NEXTJS", "REACT"]);

    assert.deepEqual(
      filters
        .filterAndSortProjects(items, {
          searchQuery: "service",
          template: "ALL",
          starredOnly: true,
          sortBy: "updated",
        })
        .map((p: { id: string }) => p.id),
      ["a"]
    );
    assert.deepEqual(
      filters
        .filterAndSortProjects(items, {
          searchQuery: "",
          template: "ALL",
          starredOnly: false,
          sortBy: "created",
        })
        .map((p: { id: string }) => p.id),
      ["b", "c", "a"]
    );
    assert.deepEqual(
      filters
        .filterAndSortProjects(items, {
          searchQuery: "",
          template: "ALL",
          starredOnly: false,
          sortBy: "name",
        })
        .map((p: { id: string }) => p.id),
      ["b", "c", "a"]
    );

    assert.equal(frameworkMeta.getFrameworkMeta("NEXTJS").invertOnDark, true);
    assert.equal(frameworkMeta.getFrameworkMeta("REACT").invertOnDark, false);
    assert.equal(frameworkMeta.getFrameworkMeta("REACT").iconSrc, "/react.svg");
  }

  console.log("ALL TASK 1.8 DASHBOARD & TERMINAL TESTS PASSED");
}
