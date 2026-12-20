import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

interface MockDbFindArgs {
  where: { id: string };
  select?: Record<string, boolean>;
  include?: Record<string, boolean>;
}

function setupTask16Mocks(compiledRoot: string) {
  const state = {
    dbFindCalls: 0,
    lastDbArgs: null as MockDbFindArgs | null,
    dbUserResult: {
      id: "user-1",
      name: "Ada Lovelace",
      email: "ada@example.com",
      role: "PREMIUM_USER",
    } as { id: string; name: string | null; email: string; role: string } | null,
    authSessionCalls: 0,
    authSessionResult: {
      user: { id: "user-1", email: "ada@example.com", role: "USER" },
    } as { user?: Record<string, unknown> } | null,
  };

  const mockDb = {
    user: {
      findUnique: async (args: MockDbFindArgs) => {
        state.dbFindCalls += 1;
        state.lastDbArgs = args;
        if (!state.dbUserResult || args.where.id !== state.dbUserResult.id) {
          return null;
        }
        return { ...state.dbUserResult };
      },
    },
  };

  const mockAuthModule = {
    auth: async () => {
      state.authSessionCalls += 1;
      return state.authSessionResult;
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
    if (request === "@/lib/db") return { db: mockDb };
    if (request === "@/auth") return mockAuthModule;
    if (request.startsWith("@/")) {
      return originalLoad.call(this, path.join(compiledRoot, request.slice(2)), parent, isMain);
    }
    return originalLoad.call(this, request, parent, isMain);
  };

  return {
    state,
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

export async function runTask16MonacoAuthTests(compiledRoot: string) {
  const { state, restore } = setupTask16Mocks(compiledRoot);

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const editorConfig = require(path.join(compiledRoot, "modules/playground/lib/editor-config.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const authUser = require(path.join(compiledRoot, "lib/auth-user.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const authActions = require(path.join(compiledRoot, "modules/auth/actions/index.js"));
    // Load Monaco's real URI implementation to verify encoding parity
    const uriFileUrl = pathToFileURL(
      path.resolve(process.cwd(), "node_modules/monaco-editor/esm/vs/base/common/uri.js")
    ).href;
    const dynamicImport = new Function("specifier", "return import(specifier)") as (
      specifier: string
    ) => Promise<unknown>;
    const uriMod = (await dynamicImport(uriFileUrl)) as {
      URI: {
        parse: (value: string) => {
          fragment: string;
          query: string;
          toString: () => string;
        };
      };
    };
    const { URI } = uriMod;

    // ------------------------------------------------------------
    // 1. Canonical Monaco Model URI Isolation & Special Characters
    // ------------------------------------------------------------
    {
      const p1 = editorConfig.buildPlaygroundModelPath("pg-1", "src/app/page.tsx");
      const p2 = editorConfig.buildPlaygroundModelPath("pg-2", "src/app/page.tsx");
      assert.notEqual(p1, p2);
      assert.equal(p1, "/pg-1/src/app/page.tsx");

      // Prefix boundary: pg-1 prefix must not match pg-10 models
      assert.ok(p1.startsWith(editorConfig.getPlaygroundModelPrefix("pg-1")));
      assert.ok(
        !editorConfig
          .buildPlaygroundModelPath("pg-10", "src/app/page.tsx")
          .startsWith(editorConfig.getPlaygroundModelPrefix("pg-1"))
      );

      // Special characters (#, ?, spaces) must never split URI fragment/query or collide
      const hashPath1 = editorConfig.buildPlaygroundModelPath("pg#1", "docs/notes #1?.md");
      const hashPath2 = editorConfig.buildPlaygroundModelPath("pg#1", "docs/notes #2?.md");
      const uri1 = URI.parse(hashPath1);
      const uri2 = URI.parse(hashPath2);
      assert.equal(uri1.fragment, "");
      assert.equal(uri1.query, "");
      assert.notEqual(uri1.toString(), uri2.toString());
      assert.ok(
        uri1.toString().startsWith(URI.parse(editorConfig.getPlaygroundModelPrefix("pg#1")).toString())
      );
    }

    // ------------------------------------------------------------
    // 2. configureMonaco Idempotency & Editor Options Calibration
    // ------------------------------------------------------------
    {
      const createMockMonaco = () => {
        const calls = {
          defineTheme: 0,
          setTheme: 0,
          jsDiag: 0,
          tsDiag: 0,
          jsComp: 0,
          tsComp: 0,
          lastTsCompiler: null as Record<string, unknown> | null,
          lastTsDiag: null as Record<string, unknown> | null,
        };
        const monaco = {
          editor: {
            defineTheme: () => {
              calls.defineTheme += 1;
            },
            setTheme: () => {
              calls.setTheme += 1;
            },
          },
          languages: {
            typescript: {
              ScriptTarget: { Latest: 99 },
              ModuleResolutionKind: { NodeJs: 2 },
              ModuleKind: { ESNext: 99 },
              JsxEmit: { ReactJSX: 4 },
              javascriptDefaults: {
                setDiagnosticsOptions: () => {
                  calls.jsDiag += 1;
                },
                setCompilerOptions: () => {
                  calls.jsComp += 1;
                },
              },
              typescriptDefaults: {
                setDiagnosticsOptions: (opts: Record<string, unknown>) => {
                  calls.tsDiag += 1;
                  calls.lastTsDiag = opts;
                },
                setCompilerOptions: (opts: Record<string, unknown>) => {
                  calls.tsComp += 1;
                  calls.lastTsCompiler = opts;
                },
              },
            },
          },
        };
        return { monaco, calls };
      };

      const m1 = createMockMonaco();
      editorConfig.configureMonaco(m1.monaco);
      editorConfig.configureMonaco(m1.monaco); // Second call on same Monaco instance is a no-op
      assert.equal(m1.calls.defineTheme, 1);
      assert.equal(m1.calls.setTheme, 1);
      assert.equal(m1.calls.jsDiag, 1);
      assert.equal(m1.calls.tsDiag, 1);
      assert.equal(m1.calls.jsComp, 1);
      assert.equal(m1.calls.tsComp, 1);
      assert.equal(m1.calls.lastTsCompiler?.module, 99);
      assert.equal(m1.calls.lastTsCompiler?.jsx, 4);
      assert.equal(m1.calls.lastTsDiag?.noSyntaxValidation, false);
      assert.equal(m1.calls.lastTsDiag?.noSemanticValidation, true);

      // Distinct Monaco instance still configures once
      const m2 = createMockMonaco();
      editorConfig.configureMonaco(m2.monaco);
      assert.equal(m2.calls.defineTheme, 1);

      // Valid Monaco option types calibrated
      assert.equal(editorConfig.defaultEditorOptions.cursorSmoothCaretAnimation, "on");
      assert.equal(editorConfig.defaultEditorOptions.occurrencesHighlight, "singleFile");
      assert.equal(editorConfig.defaultEditorOptions.wordBasedSuggestions, "matchingDocuments");
      assert.equal(editorConfig.defaultEditorOptions.hover.enabled, "on");
      assert.equal(editorConfig.defaultEditorOptions.inlineSuggest.enabled, true);
    }

    // ------------------------------------------------------------
    // 3. Keyboard Shortcut Hygiene (Save / Save All / AltGr / Modal)
    // ------------------------------------------------------------
    {
      assert.deepEqual(
        editorConfig.getSaveShortcutAction(
          { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: "s" },
          false
        ),
        { preventDefault: true, action: "save" }
      );
      assert.deepEqual(
        editorConfig.getSaveShortcutAction(
          { ctrlKey: false, metaKey: true, altKey: false, shiftKey: true, key: "S" },
          false
        ),
        { preventDefault: true, action: "save-all" }
      );
      // AltGr sets ctrlKey + altKey on international keyboards -> must not trigger save
      assert.deepEqual(
        editorConfig.getSaveShortcutAction(
          { ctrlKey: true, metaKey: false, altKey: true, shiftKey: false, key: "s" },
          false
        ),
        { preventDefault: false, action: null }
      );
      // Blocking dialog open -> prevent browser Save Page popup, do not run editor save
      assert.deepEqual(
        editorConfig.getSaveShortcutAction(
          { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: "s" },
          true
        ),
        { preventDefault: true, action: null }
      );
      // Unrelated key
      assert.deepEqual(
        editorConfig.getSaveShortcutAction(
          { ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, key: "b" },
          false
        ),
        { preventDefault: false, action: null }
      );
    }

    // ------------------------------------------------------------
    // 4. Auth JWT Optimization & Lean DB Lookup
    // ------------------------------------------------------------
    {
      state.dbFindCalls = 0;
      state.lastDbArgs = null;

      // getAuthUserProfileById selects only minimal non-secret fields (no accounts join)
      const profile = await authUser.getAuthUserProfileById("user-1");
      assert.equal(profile?.role, "PREMIUM_USER");
      assert.equal(state.dbFindCalls, 1);
      const dbArgs = state.lastDbArgs as MockDbFindArgs | null;
      assert.equal(dbArgs?.include, undefined);
      assert.deepEqual(dbArgs?.select, {
        id: true,
        name: true,
        email: true,
        role: true,
      });

      // Sign-in with user containing role -> 0 DB queries
      state.dbFindCalls = 0;
      const signInToken = await authUser.syncJwtTokenClaims({
        token: { sub: "user-1" },
        user: { name: "Ada", email: "ada@example.com", role: "ADMIN" },
      });
      assert.equal(signInToken.role, "ADMIN");
      assert.equal(signInToken.name, "Ada");
      assert.equal(state.dbFindCalls, 0);

      // Steady-state request with populated token.role -> 0 DB queries
      const steadyToken = await authUser.syncJwtTokenClaims({
        token: { sub: "user-1", name: "Ada", email: "ada@example.com", role: "ADMIN" },
      });
      assert.equal(steadyToken.role, "ADMIN");
      assert.equal(state.dbFindCalls, 0);

      // Legacy cookie missing role -> 1 lean DB backfill
      const legacyBackfilled = await authUser.syncJwtTokenClaims({
        token: { sub: "user-1" },
      });
      assert.equal(legacyBackfilled.role, "PREMIUM_USER");
      assert.equal(state.dbFindCalls, 1);

      // Next request with backfilled token -> 0 DB queries
      const afterBackfill = await authUser.syncJwtTokenClaims({
        token: legacyBackfilled,
      });
      assert.equal(afterBackfill.role, "PREMIUM_USER");
      assert.equal(state.dbFindCalls, 1);

      // Explicit session update -> refreshes from DB once
      const updatedToken = await authUser.syncJwtTokenClaims({
        token: afterBackfill,
        trigger: "update",
      });
      assert.equal(updatedToken.role, "PREMIUM_USER");
      assert.equal(state.dbFindCalls, 2);

      // Missing sub -> 0 DB queries
      const anonToken = await authUser.syncJwtTokenClaims({ token: {} });
      assert.deepEqual(anonToken, {});
      assert.equal(state.dbFindCalls, 2);
    }

    // ------------------------------------------------------------
    // 5. Server Action Surface Hardening & currentUser Check
    // ------------------------------------------------------------
    {
      // Unauthenticated user/account OAuth-token actions removed from "use server" module
      assert.equal(typeof authActions.getUserById, "undefined");
      assert.equal(typeof authActions.getAccountByUserId, "undefined");
      assert.equal(typeof authActions.currentUser, "function");

      const current = await authActions.currentUser();
      assert.equal(current?.id, "user-1");
      assert.ok(state.authSessionCalls >= 1);

      state.authSessionResult = null;
      const loggedOut = await authActions.currentUser();
      assert.equal(loggedOut, undefined);
    }

    console.log("ALL TASK 1.6 MONACO & AUTH OPTIMIZATION TESTS PASSED");
  } finally {
    restore();
  }
}
