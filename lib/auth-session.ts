import { cache } from "react";
import { auth } from "@/auth";

/**
 * Per-request memoized session getter across React Server Components and Server Actions
 * sharing the same server render pass. Falls back safely outside React cache contexts.
 */
export const getCachedServerSession =
  typeof cache === "function" ? cache(async () => auth()) : async () => auth();
