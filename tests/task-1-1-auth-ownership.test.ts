import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { NextRequest } from "next/server";

interface MockUser {
  id?: string;
  email?: string;
  name?: string;
}

interface MockPlayground {
  id: string;
  title: string;
  description: string | null;
  template: string;
  userId: string;
  templateFile: Array<{ content: string }>;
}

interface MockHarnessState {
  currentUser: MockUser | null;
  playgrounds: Map<string, MockPlayground>;
  templateUpserts: Array<{ where: unknown; update: unknown; create: unknown }>;
  playgroundUpdates: Array<{ where: unknown; data: unknown }>;
  playgroundDeletes: Array<{ where: unknown }>;
  playgroundCreates: Array<{ data: unknown }>;
  starmarkOps: Array<{ op: string; args: unknown }>;
  findManyArgs: unknown[];
}

function createHarness(): MockHarnessState {
  const state: MockHarnessState = {
    currentUser: null,
    playgrounds: new Map([
      [
        "pg-user-a",
        {
          id: "pg-user-a",
          title: "User A React App",
          description: "Owner workspace",
          template: "REACT",
          userId: "user-a",
          templateFile: [{ content: JSON.stringify({ folderName: "Root", items: [] }) }],
        },
      ],
    ]),
    templateUpserts: [],
    playgroundUpdates: [],
    playgroundDeletes: [],
    playgroundCreates: [],
    starmarkOps: [],
    findManyArgs: [],
  };
  return state;
}

function setupModuleMocks(state: MockHarnessState, compiledRoot: string) {
  const mockDb = {
    playground: {
      findMany: async (args: { where?: { userId?: string } }) => {
        state.findManyArgs.push(args);
        const uid = args?.where?.userId;
        const all = Array.from(state.playgrounds.values());
        return uid === undefined ? all : all.filter((p) => p.userId === uid);
      },
      findUnique: async (args: { where: { id: string } }) => {
        return state.playgrounds.get(args.where.id) ?? null;
      },
      findFirst: async (args: { where: { id: string; userId?: string } }) => {
        const pg = state.playgrounds.get(args.where.id);
        if (!pg) return null;
        if (args.where.userId && pg.userId !== args.where.userId) return null;
        return pg;
      },
      create: async (args: { data: Omit<MockPlayground, "id" | "templateFile"> }) => {
        state.playgroundCreates.push(args);
        const created: MockPlayground = {
          id: `pg-new-${state.playgroundCreates.length}`,
          title: args.data.title,
          description: args.data.description ?? null,
          template: args.data.template,
          userId: args.data.userId,
          templateFile: [],
        };
        state.playgrounds.set(created.id, created);
        return created;
      },
      update: async (args: { where: { id: string }; data: { title?: string; description?: string } }) => {
        state.playgroundUpdates.push(args);
        const existing = state.playgrounds.get(args.where.id);
        if (!existing) throw new Error("Not found");
        const updated = { ...existing, ...args.data };
        state.playgrounds.set(existing.id, updated);
        return updated;
      },
      delete: async (args: { where: { id: string } }) => {
        state.playgroundDeletes.push(args);
        const existing = state.playgrounds.get(args.where.id);
        if (!existing) throw new Error("Not found");
        state.playgrounds.delete(args.where.id);
        return existing;
      },
    },
    templateFile: {
      create: async (args: { data: { playgroundId: string; content: string } }) => {
        const pg = state.playgrounds.get(args.data.playgroundId);
        if (pg) {
          pg.templateFile.push({ content: args.data.content });
        }
        return { id: `tf-${Date.now()}`, ...args.data };
      },
      upsert: async (args: { where: unknown; update: unknown; create: unknown }) => {
        state.templateUpserts.push(args);
        return { id: "tf-1", ...args };
      },
    },
    starmark: {
      upsert: async (args: unknown) => {
        state.starmarkOps.push({ op: "upsert", args });
        return args;
      },
      deleteMany: async (args: unknown) => {
        state.starmarkOps.push({ op: "deleteMany", args });
        return { count: 1 };
      },
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      return fn(mockDb);
    },
  };

  const mockAuthActions = {
    currentUser: async () => state.currentUser,
  };

  const mockNextCache = {
    revalidatePath: () => {},
  };

  const modAny = Module as unknown as {
    _load: (request: string, parent: NodeModule | null, isMain: boolean) => unknown;
  };
  const originalLoad = modAny._load;

  modAny._load = function patchedLoad(request: string, parent: NodeModule | null, isMain: boolean) {
    if (request === "@/lib/db") return { db: mockDb };
    if (request === "@/modules/auth/actions") return mockAuthActions;
    if (request === "next/cache") return mockNextCache;
    if (request.startsWith("@/")) {
      const resolved = path.join(compiledRoot, request.slice(2));
      return originalLoad.call(this, resolved, parent, isMain);
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  const normalizedRoot = path.normalize(compiledRoot);
  for (const cachedKey of Object.keys(require.cache)) {
    if (cachedKey.startsWith(normalizedRoot)) {
      delete require.cache[cachedKey];
    }
  }

  return () => {
    modAny._load = originalLoad;
    for (const cachedKey of Object.keys(require.cache)) {
      if (cachedKey.startsWith(normalizedRoot)) {
        delete require.cache[cachedKey];
      }
    }
  };
}

export async function runTask11SecurityTests(compiledRoot: string) {
  const state = createHarness();
  const restoreMocks = setupModuleMocks(state, compiledRoot);
  const origFetch = globalThis.fetch;
  const origGroqKey = process.env.GROQ_API_KEY;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { evaluateProxyAuth } = require(path.join(compiledRoot, "lib/proxy-auth.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const templateRoute = require(path.join(compiledRoot, "app/api/template/[id]/route.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const completionRoute = require(path.join(compiledRoot, "app/api/code-completion/route.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const dashboardActions = require(path.join(compiledRoot, "modules/dashboard/actions/index.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const playgroundActions = require(path.join(compiledRoot, "modules/playground/actions/index.js"));

    // ------------------------------------------------------------
    // 1. Proxy / Middleware Behavior (401 JSON for APIs, / stays protected)
    // ------------------------------------------------------------
    {
      const apiCompletionUnauth = evaluateProxyAuth({
        nextUrl: new URL("http://localhost:3000/api/code-completion"),
        isLoggedIn: false,
      });
      assert.equal(apiCompletionUnauth.status, 401);
      assert.deepEqual(await apiCompletionUnauth.json(), { error: "Unauthorized" });

      const apiTemplateUnauth = evaluateProxyAuth({
        nextUrl: new URL("http://localhost:3000/api/template/pg-user-a"),
        isLoggedIn: false,
      });
      assert.equal(apiTemplateUnauth.status, 401);
      assert.deepEqual(await apiTemplateUnauth.json(), { error: "Unauthorized" });

      const apiRootUnauth = evaluateProxyAuth({
        nextUrl: new URL("http://localhost:3000/api"),
        isLoggedIn: false,
      });
      assert.equal(apiRootUnauth.status, 401);

      const authRouteAllowed = evaluateProxyAuth({
        nextUrl: new URL("http://localhost:3000/api/auth/signin"),
        isLoggedIn: false,
      });
      assert.equal(authRouteAllowed.status, 200);

      // "/" is public so unauthenticated visitors see the landing page
      const homeUnauth = evaluateProxyAuth({
        nextUrl: new URL("http://localhost:3000/"),
        isLoggedIn: false,
      });
      assert.equal(homeUnauth.status, 200);

      // "/dashboard" and "/playground/[id]" must remain protected behind authentication
      const dashUnauth = evaluateProxyAuth({
        nextUrl: new URL("http://localhost:3000/dashboard"),
        isLoggedIn: false,
      });
      assert.equal(dashUnauth.status, 307);
      assert.equal(dashUnauth.headers.get("location"), "http://localhost:3000/auth/sign-in");

      const playgroundUnauth = evaluateProxyAuth({
        nextUrl: new URL("http://localhost:3000/playground/pg-user-a"),
        isLoggedIn: false,
      });
      assert.equal(playgroundUnauth.status, 307);
      assert.equal(playgroundUnauth.headers.get("location"), "http://localhost:3000/auth/sign-in");

      const homeAuth = evaluateProxyAuth({
        nextUrl: new URL("http://localhost:3000/"),
        isLoggedIn: true,
      });
      assert.equal(homeAuth.status, 200);
    }

    // ------------------------------------------------------------
    // 2. API Routes Defense-in-Depth Auth & Ownership
    // ------------------------------------------------------------
    {
      // Unauthenticated GET /api/template/[id] -> 401 JSON
      state.currentUser = null;
      const res401 = await templateRoute.GET(
        new NextRequest("http://localhost:3000/api/template/pg-user-a"),
        { params: Promise.resolve({ id: "pg-user-a" }) }
      );
      assert.equal(res401.status, 401);
      assert.deepEqual(await res401.json(), { error: "Unauthorized" });

      // Cross-user GET /api/template/[id] -> 403 JSON
      state.currentUser = { id: "user-b" };
      const res403 = await templateRoute.GET(
        new NextRequest("http://localhost:3000/api/template/pg-user-a"),
        { params: Promise.resolve({ id: "pg-user-a" }) }
      );
      assert.equal(res403.status, 403);
      assert.deepEqual(await res403.json(), { error: "Forbidden" });

      // Non-existent playground -> 404 JSON
      const res404 = await templateRoute.GET(
        new NextRequest("http://localhost:3000/api/template/missing"),
        { params: Promise.resolve({ id: "missing" }) }
      );
      assert.equal(res404.status, 404);

      // Owner GET /api/template/[id] -> 200 JSON
      state.currentUser = { id: "user-a" };
      const res200 = await templateRoute.GET(
        new NextRequest("http://localhost:3000/api/template/pg-user-a"),
        { params: Promise.resolve({ id: "pg-user-a" }) }
      );
      assert.equal(res200.status, 200);
      const tplJson = await res200.json();
      assert.equal(tplJson.success, true);
      assert.ok(tplJson.templateJson);

      // Unauthenticated POST /api/code-completion -> 401 JSON
      state.currentUser = null;
      const ai401 = await completionRoute.POST(
        new NextRequest("http://localhost:3000/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileContent: "const a = ",
            cursorLine: 0,
            cursorColumn: 10,
            suggestionType: "completion",
          }),
        })
      );
      assert.equal(ai401.status, 401);
      assert.deepEqual(await ai401.json(), { error: "Unauthorized", stage: "auth" });

      // Authenticated POST /api/code-completion -> reaches Groq handler
      state.currentUser = { id: "user-a" };
      process.env.GROQ_API_KEY = "gsk_test_key";
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: "1;" }, finish_reason: "stop" }] }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )) as typeof fetch;

      const ai200 = await completionRoute.POST(
        new NextRequest("http://localhost:3000/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileContent: "const a = ",
            cursorLine: 0,
            cursorColumn: 10,
            suggestionType: "completion",
            fileName: "index.ts",
          }),
        })
      );
      assert.equal(ai200.status, 200);
    }

    // ------------------------------------------------------------
    // 3. Unauthenticated Server Actions Reject Without Touching DB
    // ------------------------------------------------------------
    {
      state.currentUser = null;
      const folder = { folderName: "Root", items: [] };

      await assert.rejects(() => dashboardActions.getAllPlaygroundForUser(), /Unauthorized/);
      await assert.rejects(
        () => dashboardActions.createPlayground({ title: "X", template: "REACT" }),
        /Unauthorized/
      );
      await assert.rejects(() => dashboardActions.deletePlaygroundById("pg-user-a"), /Unauthorized/);
      await assert.rejects(
        () => dashboardActions.editPlaygroundById("pg-user-a", { title: "Hacked" }),
        /Unauthorized/
      );
      await assert.rejects(() => dashboardActions.duplicatePlaygroundById("pg-user-a"), /Unauthorized/);
      await assert.rejects(() => dashboardActions.toggleStarMarked("pg-user-a", true), /Unauthorized/);

      await assert.rejects(() => playgroundActions.getAllPlaygroundForUser(), /Unauthorized/);
      await assert.rejects(
        () => playgroundActions.createPlayground({ title: "X", template: "REACT" }),
        /Unauthorized/
      );
      await assert.rejects(() => playgroundActions.getPlaygroundById("pg-user-a"), /Unauthorized/);
      await assert.rejects(() => playgroundActions.SaveUpdatedCode("pg-user-a", folder), /Unauthorized/);
      await assert.rejects(() => playgroundActions.deleteProjectById("pg-user-a"), /Unauthorized/);
      await assert.rejects(
        () => playgroundActions.editProjectById("pg-user-a", { title: "Hacked", description: "" }),
        /Unauthorized/
      );
      await assert.rejects(() => playgroundActions.duplicateProjectById("pg-user-a"), /Unauthorized/);
      await assert.rejects(() => playgroundActions.toggleStarMarked("pg-user-a", true), /Unauthorized/);

      assert.equal(state.findManyArgs.length, 0);
      assert.equal(state.playgroundCreates.length, 0);
      assert.equal(state.playgroundUpdates.length, 0);
      assert.equal(state.playgroundDeletes.length, 0);
      assert.equal(state.templateUpserts.length, 0);
      assert.equal(state.starmarkOps.length, 0);
    }

    // ------------------------------------------------------------
    // 4. Cross-User Ownership Violations (User B vs User A's Playground)
    // ------------------------------------------------------------
    {
      state.currentUser = { id: "user-b" };
      const folder = { folderName: "Root", items: [] };

      // User B listing playgrounds must filter to user-b only (returns [])
      const userBList = await dashboardActions.getAllPlaygroundForUser();
      assert.deepEqual(userBList, []);

      // Cross-user read, save, edit, duplicate, star, delete all throw Forbidden
      await assert.rejects(() => playgroundActions.getPlaygroundById("pg-user-a"), /Forbidden/);
      await assert.rejects(() => playgroundActions.SaveUpdatedCode("pg-user-a", folder), /Forbidden/);
      await assert.rejects(() => dashboardActions.deletePlaygroundById("pg-user-a"), /Forbidden/);
      await assert.rejects(
        () => dashboardActions.editPlaygroundById("pg-user-a", { title: "Stolen" }),
        /Forbidden/
      );
      await assert.rejects(() => dashboardActions.duplicatePlaygroundById("pg-user-a"), /Forbidden/);
      await assert.rejects(() => dashboardActions.toggleStarMarked("pg-user-a", true), /Forbidden/);

      await assert.rejects(() => playgroundActions.deleteProjectById("pg-user-a"), /Forbidden/);
      await assert.rejects(
        () => playgroundActions.editProjectById("pg-user-a", { title: "Stolen", description: "" }),
        /Forbidden/
      );
      await assert.rejects(() => playgroundActions.duplicateProjectById("pg-user-a"), /Forbidden/);
      await assert.rejects(() => playgroundActions.toggleStarMarked("pg-user-a", true), /Forbidden/);

      assert.equal(state.playgroundCreates.length, 0);
      assert.equal(state.playgroundUpdates.length, 0);
      assert.equal(state.playgroundDeletes.length, 0);
      assert.equal(state.templateUpserts.length, 0);
      assert.equal(state.starmarkOps.length, 0);
    }

    // ------------------------------------------------------------
    // 5. Input Validation & Mass-Assignment Protection + Owner Success
    // ------------------------------------------------------------
    {
      state.currentUser = { id: "user-a" };

      await assert.rejects(
        () => dashboardActions.createPlayground({ title: "   ", template: "REACT" }),
        /Project title is required/
      );
      await assert.rejects(
        () =>
          dashboardActions.createPlayground({
            title: "Bad",
            template: "PYTHON" as unknown as "REACT",
          }),
        /Invalid template type/
      );
      await assert.rejects(
        () =>
          playgroundActions.SaveUpdatedCode(
            "pg-user-a",
            { invalid: true } as unknown as { folderName: string; items: [] }
          ),
        /Template folder must include folderName and items/
      );

      await assert.rejects(
        () => dashboardActions.deletePlaygroundById("missing-id"),
        /Playground not found/
      );
      await assert.rejects(
        () => playgroundActions.getPlaygroundById("missing-id"),
        /Playground not found/
      );
      await assert.rejects(
        () => playgroundActions.SaveUpdatedCode("missing-id", { folderName: "Root", items: [] }),
        /Playground not found/
      );
      await assert.rejects(
        () => dashboardActions.deletePlaygroundById("   "),
        /Playground ID is required/
      );
      await assert.rejects(
        () => dashboardActions.toggleStarMarked("pg-user-a", "yes" as unknown as boolean),
        /isChecked must be a boolean/
      );

      // Mass assignment attempt: injected userId / template must NOT reach Prisma update
      await dashboardActions.editPlaygroundById("pg-user-a", {
        title: "  Updated Title  ",
        description: "  Clean Desc  ",
        userId: "attacker-id",
        template: "HONO",
      } as unknown as { title: string; description?: string });

      const lastUpdate = state.playgroundUpdates.at(-1) as {
        data: Record<string, unknown>;
      };
      assert.deepEqual(Object.keys(lastUpdate.data).sort(), ["description", "title"]);
      assert.equal(lastUpdate.data.title, "Updated Title");
      assert.equal(lastUpdate.data.description, "Clean Desc");
      assert.equal(lastUpdate.data.userId, undefined);
      assert.equal(lastUpdate.data.template, undefined);

      await playgroundActions.editProjectById("pg-user-a", {
        title: "  Updated Title  ",
        description: "  Clean Desc  ",
        userId: "attacker-id",
        template: "HONO",
      } as unknown as { title: string; description: string });
      const lastProjectUpdate = state.playgroundUpdates.at(-1) as {
        data: Record<string, unknown>;
      };
      assert.deepEqual(Object.keys(lastProjectUpdate.data).sort(), ["description", "title"]);
      assert.equal(lastProjectUpdate.data.userId, undefined);
      assert.equal(lastProjectUpdate.data.template, undefined);

      // Owner operations succeed
      const ownedPg = await playgroundActions.getPlaygroundById("pg-user-a");
      assert.equal(ownedPg?.title, "Updated Title");

      await playgroundActions.SaveUpdatedCode("pg-user-a", { folderName: "Root", items: [] });
      assert.equal(state.templateUpserts.length, 1);

      const starRes = await dashboardActions.toggleStarMarked("pg-user-a", true);
      assert.deepEqual(starRes, { success: true, isMarked: true });

      const dup = await dashboardActions.duplicatePlaygroundById("pg-user-a");
      assert.equal(dup.userId, "user-a");
      assert.equal(dup.title, "Updated Title (copy)");

      await dashboardActions.deletePlaygroundById(dup.id);
      assert.equal(state.playgroundDeletes.length, 1);
    }

    console.log("ALL TASK 1.1 SECURITY & OWNERSHIP TESTS PASSED");
  } finally {
    restoreMocks();
    globalThis.fetch = origFetch;
    if (origGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = origGroqKey;
  }
}
