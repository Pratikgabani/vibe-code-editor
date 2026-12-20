import type { UserRole } from "@prisma/client";
import type { JWT } from "next-auth/jwt";
import { db } from "@/lib/db";

export interface AuthUserProfile {
  id: string;
  name: string | null;
  email: string;
  role: UserRole;
}

/**
 * Fetches minimal user identity fields required for JWT/session claims.
 * Deliberately excludes OAuth Account rows/tokens and lives outside "use server" actions.
 */
export async function getAuthUserProfileById(id: string): Promise<AuthUserProfile | null> {
  try {
    return await db.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
      },
    });
  } catch (error) {
    console.error("Failed to fetch user auth profile:", error);
    return null;
  }
}

export interface SyncJwtClaimsInput {
  token: JWT;
  user?: {
    name?: string | null;
    email?: string | null;
    role?: UserRole;
  } | null;
  trigger?: string;
  lookupUserProfile?: (userId: string) => Promise<AuthUserProfile | null>;
}

/**
 * Synchronizes JWT claims without querying MongoDB on steady-state requests.
 * Populates claims directly from `user` on sign-in, and only queries the DB
 * on explicit session updates (`trigger === "update"`) or missing `role` claims.
 */
export async function syncJwtTokenClaims({
  token,
  user,
  trigger,
  lookupUserProfile = getAuthUserProfileById,
}: SyncJwtClaimsInput): Promise<JWT> {
  if (!token.sub) {
    return token;
  }

  if (user) {
    if (user.name !== undefined) token.name = user.name;
    if (user.email !== undefined) token.email = user.email;
    if (user.role) {
      token.role = user.role;
      return token;
    }
  }

  const needsLookup = trigger === "update" || !token.role;
  if (!needsLookup) {
    return token;
  }

  const existingUser = await lookupUserProfile(token.sub);
  if (!existingUser) {
    return token;
  }

  token.name = existingUser.name;
  token.email = existingUser.email;
  token.role = existingUser.role;
  return token;
}
