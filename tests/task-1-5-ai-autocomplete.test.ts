import assert from "node:assert/strict";
import Module from "node:module";
import path from "node:path";
import { NextRequest } from "next/server";

interface MockUser {
  id?: string;
}

function setupTask15Mocks(compiledRoot: string) {
  const state: { currentUser: MockUser | null } = {
    currentUser: { id: "user-a" },
  };

  const mockAuthActions = {
    currentUser: async () => state.currentUser,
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
    if (request === "@/modules/auth/actions") return mockAuthActions;
    if (request === "@/lib/db") return { db: {} };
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

export async function runTask15AIAutocompleteTests(compiledRoot: string) {
  const { state, restore } = setupTask15Mocks(compiledRoot);
  const origFetch = globalThis.fetch;
  const origGroqKey = process.env.GROQ_API_KEY;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rateLimit = require(path.join(compiledRoot, "modules/playground/lib/ai-rate-limit.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const cacheMod = require(path.join(compiledRoot, "modules/playground/lib/ai-cache.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const controllerMod = require(path.join(compiledRoot, "modules/playground/lib/ai-suggestion-controller.js"));
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const route = require(path.join(compiledRoot, "app/api/code-completion/route.js"));

    // ------------------------------------------------------------
    // 1. Retry-After Parsing, Backoff, Concurrent Cooldown & Recovery
    // ------------------------------------------------------------
    {
      const now = 1_000_000;
      assert.equal(rateLimit.parseRetryAfterMs("12", now), 12_000);
      assert.equal(rateLimit.parseRetryAfterMs("0", now), 1_000); // clamped >= 1s
      assert.equal(rateLimit.parseRetryAfterMs("999", now), 120_000); // clamped <= 120s
      assert.equal(
        rateLimit.parseRetryAfterMs(new Date(now + 15_000).toUTCString(), now),
        15_000
      );
      assert.equal(rateLimit.parseRetryAfterMs("invalid-date", now), null);
      assert.equal(rateLimit.parseRetryAfterMs(null, now), null);

      const tracker = rateLimit.createCooldownTracker();
      // First 429 without Retry-After -> 3s; concurrent 429 inside same window keeps epoch 1
      const d1 = tracker.recordRateLimit({}, now);
      const d1Concurrent = tracker.recordRateLimit({}, now + 100);
      assert.equal(d1, 3_000);
      assert.ok(d1Concurrent <= 3_000);

      // Next epoch after 3s expires -> doubles to 6s
      const d2 = tracker.recordRateLimit({}, now + 4_000);
      assert.equal(d2, 6_000);

      // Success resets backoff back to 3s
      tracker.recordSuccess();
      assert.equal(tracker.isInCooldown(now + 4_000), false);
      assert.equal(tracker.recordRateLimit({}, now + 4_000), 3_000);
    }

    // ------------------------------------------------------------
    // 2. LRU Cache Eviction, TTL, Isolation & Invalid Exclusion
    // ------------------------------------------------------------
    {
      const lru = cacheMod.createCompletionLRUCache({ maxEntries: 2, ttlMs: 5_000 });
      const now = 500_000;

      const key1 = cacheMod.buildCompletionCacheKey({
        playgroundId: "pg-a",
        filePath: "src/index.ts",
        language: "typescript",
        suggestionType: "completion",
        fileContent: "const a = ",
        cursorLine: 0,
        cursorColumn: 10,
      });
      const key2 = cacheMod.buildCompletionCacheKey({
        playgroundId: "pg-a",
        filePath: "utils/index.ts",
        language: "typescript",
        suggestionType: "completion",
        fileContent: "const a = ",
        cursorLine: 0,
        cursorColumn: 10,
      });
      const key3 = cacheMod.buildCompletionCacheKey({
        playgroundId: "pg-b",
        filePath: "src/index.ts",
        language: "typescript",
        suggestionType: "completion",
        fileContent: "const a = ",
        cursorLine: 0,
        cursorColumn: 10,
      });

      assert.notEqual(key1, key2); // Different canonical path
      assert.notEqual(key1, key3); // Different playground ID

      lru.set(key1, { suggestion: "1;", position: { line: 1, column: 11 } }, now);
      lru.set(key2, { suggestion: "2;", position: { line: 1, column: 11 } }, now);
      // Access key1 to make key2 least-recently-used
      assert.equal(lru.get(key1, now + 100)?.suggestion, "1;");
      lru.set(key3, { suggestion: "3;", position: { line: 1, column: 11 } }, now + 200);

      // key2 evicted, key1 and key3 retained
      assert.equal(lru.get(key2, now + 300), null);
      assert.equal(lru.get(key1, now + 300)?.suggestion, "1;");
      assert.equal(lru.get(key3, now + 300)?.suggestion, "3;");

      // TTL expiration
      assert.equal(lru.get(key1, now + 5_001), null);

      // Empty / unavailable responses never cached
      lru.set("empty-k", { suggestion: "   ", position: { line: 1, column: 1 } }, now);
      lru.set(
        "unavail-k",
        { suggestion: "// AI suggestion unavailable", position: { line: 1, column: 1 } },
        now
      );
      assert.equal(lru.get("empty-k", now), null);
      assert.equal(lru.get("unavail-k", now), null);
    }

    // ------------------------------------------------------------
    // 3. Large-File Context Window Slicing & Exact Cursor Adjustment
    // ------------------------------------------------------------
    {
      const fillerLines = Array.from({ length: 1200 }, (_, idx) => `const line_${idx} = ${"x".repeat(55)};`);
      const targetLineContent = "function computeTotal(items: number[]) { return items.";
      fillerLines[600] = targetLineContent;
      const hugeFile = fillerLines.join("\n");
      assert.ok(hugeFile.length > 50_000);

      const extracted = cacheMod.extractCompletionContextWindow(
        hugeFile,
        600,
        targetLineContent.length
      );
      assert.equal(extracted.sliced, true);
      assert.ok(extracted.content.length < 46_000);

      const slicedLines = extracted.content.split("\n");
      assert.equal(slicedLines[extracted.cursorLine], targetLineContent);
      assert.equal(extracted.cursorColumn, targetLineContent.length);

      // Single ultra-long line adjusts cursorColumn accurately too
      const longSingleLine = `${"a".repeat(30_000)}const x = user.${"b".repeat(30_000)}`;
      const singleLineCol = 30_000 + "const x = user.".length;
      const extractedSingle = cacheMod.extractCompletionContextWindow(
        longSingleLine,
        0,
        singleLineCol
      );
      assert.equal(extractedSingle.sliced, true);
      assert.equal(extractedSingle.cursorLine, 0);
      assert.equal(
        extractedSingle.content.slice(
          extractedSingle.cursorColumn - "const x = user.".length,
          extractedSingle.cursorColumn
        ),
        "const x = user."
      );
    }

    // ------------------------------------------------------------
    // 4. Smart Backspace / Deletion & Multi-Change Filtering
    // ------------------------------------------------------------
    {
      // Pure deletion after normal identifier -> suppressed
      const dSuppressed = rateLimit.evaluateEditCompletionTrigger(
        [{ rangeLength: 1, text: "" }],
        "const myVar"
      );
      assert.equal(dSuppressed.shouldTrigger, false);

      // Pure deletion pausing at incomplete construct -> slower 850ms trigger
      const dMember = rateLimit.evaluateEditCompletionTrigger(
        [{ rangeLength: 3, text: "" }],
        "user."
      );
      assert.equal(dMember.shouldTrigger, true);
      assert.equal(dMember.delayMs, 850);

      const dAssign = rateLimit.evaluateEditCompletionTrigger(
        [{ rangeLength: 2, text: "" }],
        "const result = "
      );
      assert.equal(dAssign.shouldTrigger, true);
      assert.equal(dAssign.delayMs, 850);

      // Mixed multi-change (deletion + insertion) -> standard 600ms debounce
      const mixed = rateLimit.evaluateEditCompletionTrigger(
        [
          { rangeLength: 2, text: "" },
          { rangeLength: 0, text: "foo" },
        ],
        "const foo"
      );
      assert.equal(mixed.shouldTrigger, true);
      assert.equal(mixed.delayMs, 600);
    }

    // ------------------------------------------------------------
    // 5. Controller Lifecycle: Deduplication, Cache Hits, 429 Cooldown,
    //    Abort Cancellation, Project Switch Isolation & Recovery
    // ------------------------------------------------------------
    {
      let mockNow = 2_000_000;
      let fetchCalls = 0;
      let nextHandler!: (init?: RequestInit) => Promise<Response>;

      const controller = controllerMod.createAISuggestionController({
        nowFn: () => mockNow,
        fetchFn: (async (_url: string, init?: RequestInit) => {
          fetchCalls += 1;
          return nextHandler(init);
        }) as unknown as typeof fetch,
      });

      const patches: Array<Record<string, unknown>> = [];
      const baseInput = {
        playgroundId: "pg-1",
        filePath: "src/app.ts",
        fileName: "app.ts",
        language: "typescript",
        fileContent: "const sum = (a: number, b: number) => ",
        cursorLine1Based: 1,
        cursorColumn1Based: 39,
        suggestionType: "completion",
        isEnabled: true,
        onStatePatch: (p: Record<string, unknown>) => patches.push(p),
      };

      // A. Identical concurrent in-flight requests are deduplicated into 1 fetch
      let releaseFirstFetch!: () => void;
      nextHandler = () =>
        new Promise<Response>((resolve) => {
          releaseFirstFetch = () =>
            resolve(
              new Response(JSON.stringify({ suggestion: "a + b;" }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
              })
            );
        });

      const pA = controller.requestCompletion(baseInput);
      const pB = controller.requestCompletion(baseInput);
      assert.equal(fetchCalls, 1);
      const resB = await pB;
      assert.equal(resB.status, "deduplicated");
      releaseFirstFetch();
      const resA = await pA;
      assert.equal(resA.status, "completed");
      assert.equal(resA.suggestion, "a + b;");

      // B. Repeated identical request hits LRU cache (zero extra fetch)
      const cachedRes = await controller.requestCompletion(baseInput);
      assert.equal(cachedRes.status, "cache-hit");
      assert.equal(cachedRes.suggestion, "a + b;");
      assert.equal(fetchCalls, 1);

      // C. 429 triggers client cooldown honoring Retry-After, blocks new requests, still serves cache!
      nextHandler = async () =>
        new Response(JSON.stringify({ error: "Rate limited" }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "10" },
        });

      const rateLimitedInput = {
        ...baseInput,
        fileContent: "const diff = (a: number, b: number) => ",
      };
      const r429 = await controller.requestCompletion(rateLimitedInput);
      assert.equal(r429.status, "error");
      assert.equal(patches.at(-1)?.errorKind, "rate-limit");
      assert.equal(patches.at(-1)?.cooldownUntil, mockNow + 10_000);
      assert.equal(fetchCalls, 2);

      // During cooldown: uncached request is blocked without hitting fetch
      const blocked = await controller.requestCompletion({
        ...rateLimitedInput,
        fileContent: "const mult = (a: number, b: number) => ",
      });
      assert.equal(blocked.status, "cooldown-blocked");
      assert.equal(fetchCalls, 2);

      // During cooldown: previously cached baseInput STILL serves cache hit!
      const cachedDuringCooldown = await controller.requestCompletion(baseInput);
      assert.equal(cachedDuringCooldown.status, "cache-hit");
      assert.equal(fetchCalls, 2);

      // Advance clock past cooldown -> recovery succeeds and clears prior error
      mockNow += 11_000;
      nextHandler = async () =>
        new Response(JSON.stringify({ suggestion: "a - b;" }), { status: 200 });
      const recovered = await controller.requestCompletion(rateLimitedInput);
      assert.equal(recovered.status, "completed");
      assert.equal(patches.at(-1)?.error, null);
      assert.equal(patches.at(-1)?.errorKind, null);

      // D. Aborted request & project switch discard stale response without setting user-facing error
      patches.length = 0;
      nextHandler = (init?: RequestInit) =>
        new Promise<Response>((resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const abortErr = new Error("Aborted");
            abortErr.name = "AbortError";
            reject(abortErr);
          });
          setTimeout(
            () => resolve(new Response(JSON.stringify({ suggestion: "STALE" }), { status: 200 })),
            30
          );
        });

      const inFlightOld = controller.requestCompletion({
        ...baseInput,
        fileContent: "const old = ",
        cursorColumn1Based: 13,
      });
      controller.resetForProject("pg-2");
      const abortedOutcome = await inFlightOld;
      assert.equal(abortedOutcome.status, "aborted");
      assert.equal(patches.some((p) => Boolean(p.error)), false);
    }

    // ------------------------------------------------------------
    // 6. Backend /api/code-completion Validation, 413, Cooldown & Sanitization
    // ------------------------------------------------------------
    {
      // Auth regression (401)
      state.currentUser = null;
      const unauth = await route.POST(
        new NextRequest("http://localhost:3000/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileContent: "const x = 1;",
            cursorLine: 0,
            cursorColumn: 12,
            suggestionType: "completion",
          }),
        })
      );
      assert.equal(unauth.status, 401);

      state.currentUser = { id: "user-a" };

      // Malformed JSON -> 400
      const badJson = await route.POST(
        new NextRequest("http://localhost:3000/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{broken",
        })
      );
      assert.equal(badJson.status, 400);

      // Invalid params -> 400
      const badParams = await route.POST(
        new NextRequest("http://localhost:3000/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileContent: "const x = 1;",
            cursorLine: -1,
            cursorColumn: 0,
            suggestionType: "completion",
          }),
        })
      );
      assert.equal(badParams.status, 400);

      // Oversized fileContent -> 413
      const oversized = await route.POST(
        new NextRequest("http://localhost:3000/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileContent: "x".repeat(120_500),
            cursorLine: 0,
            cursorColumn: 10,
            suggestionType: "completion",
          }),
        })
      );
      assert.equal(oversized.status, 413);

      // Missing GROQ_API_KEY -> 503 sanitized without exposing secrets
      delete process.env.GROQ_API_KEY;
      const missingKeyRes = await route.POST(
        new NextRequest("http://localhost:3000/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileContent: "const x = ",
            cursorLine: 0,
            cursorColumn: 10,
            suggestionType: "completion",
          }),
        })
      );
      assert.equal(missingKeyRes.status, 503);

      // Upstream Groq 502 raw secret/internal error sanitized cleanly
      process.env.GROQ_API_KEY = "gsk_super_secret_do_not_leak";
      let upstreamCalls = 0;
      globalThis.fetch = (async () => {
        upstreamCalls += 1;
        return new Response(
          JSON.stringify({
            error: { message: "INTERNAL_SECRET_TRACE gsk_super_secret_do_not_leak" },
          }),
          { status: 500, headers: { "Content-Type": "application/json" } }
        );
      }) as unknown as typeof fetch;

      const sanitized502 = await route.POST(
        new NextRequest("http://localhost:3000/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileContent: "const x = ",
            cursorLine: 0,
            cursorColumn: 10,
            suggestionType: "completion",
          }),
        })
      );
      assert.equal(sanitized502.status, 502);
      const body502 = await sanitized502.json();
      assert.equal(String(body502.error).includes("INTERNAL_SECRET_TRACE"), false);
      assert.equal(String(body502.error).includes("gsk_"), false);

      // Upstream Groq 429 propagates Retry-After and triggers per-process server cooldown
      globalThis.fetch = (async () => {
        upstreamCalls += 1;
        return new Response(JSON.stringify({ error: { message: "rate limit" } }), {
          status: 429,
          headers: { "Content-Type": "application/json", "Retry-After": "9" },
        });
      }) as unknown as typeof fetch;

      const callsBefore429 = upstreamCalls;
      const upstream429 = await route.POST(
        new NextRequest("http://localhost:3000/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileContent: "const x = ",
            cursorLine: 0,
            cursorColumn: 10,
            suggestionType: "completion",
          }),
        })
      );
      assert.equal(upstream429.status, 429);
      assert.equal(upstream429.headers.get("retry-after"), "9");
      assert.equal(upstreamCalls, callsBefore429 + 1);

      // Second immediate call short-circuits cleanly on server without calling Groq again
      const shortCircuit429 = await route.POST(
        new NextRequest("http://localhost:3000/api/code-completion", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            fileContent: "const y = ",
            cursorLine: 0,
            cursorColumn: 10,
            suggestionType: "completion",
          }),
        })
      );
      assert.equal(shortCircuit429.status, 429);
      assert.ok(Number(shortCircuit429.headers.get("retry-after")) >= 1);
      assert.equal(upstreamCalls, callsBefore429 + 1);
    }

    console.log("ALL TASK 1.5 AI AUTOCOMPLETE TESTS PASSED");
  } finally {
    restore();
    globalThis.fetch = origFetch;
    if (origGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = origGroqKey;
  }
}
