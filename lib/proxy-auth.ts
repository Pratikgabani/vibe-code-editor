import { NextResponse } from "next/server";
import {
  DEFAULT_LOGIN_REDIRECT,
  apiAuthPrefix,
  authRoutes,
  publicRoutes,
} from "@/routes";

export interface ProxyAuthInput {
  nextUrl: URL;
  isLoggedIn: boolean;
}

/**
 * Evaluates route access for proxy.ts:
 * - Allows NextAuth endpoints under /api/auth
 * - Redirects logged-in users away from auth routes
 * - Returns 401 JSON for unauthenticated /api or /trpc requests
 * - Redirects unauthenticated page requests to /auth/sign-in
 */
export function evaluateProxyAuth({ nextUrl, isLoggedIn }: ProxyAuthInput): Response {
  const { pathname } = nextUrl;

  const isApiAuthRoute = pathname.startsWith(apiAuthPrefix);
  if (isApiAuthRoute) {
    return NextResponse.next();
  }

  const isAuthRoute = authRoutes.includes(pathname);
  if (isAuthRoute) {
    if (isLoggedIn) {
      return NextResponse.redirect(new URL(DEFAULT_LOGIN_REDIRECT, nextUrl));
    }
    return NextResponse.next();
  }

  const isPublicRoute = publicRoutes.includes(pathname);
  const isApiOrTrpcRoute =
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/trpc" ||
    pathname.startsWith("/trpc/");

  if (!isPublicRoute && !isLoggedIn) {
    if (isApiOrTrpcRoute) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.redirect(new URL("/auth/sign-in", nextUrl));
  }

  return NextResponse.next();
}
