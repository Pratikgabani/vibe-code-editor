import { auth } from "@/auth";
import { evaluateProxyAuth } from "@/lib/proxy-auth";

export default auth((req) => {
  return evaluateProxyAuth({
    nextUrl: req.nextUrl,
    isLoggedIn: !!req.auth?.user?.id,
  });
});

export const config = {
  matcher: [
    "/((?!.+\\.[\\w]+$|_next).*)",
    "/",
    "/(api|trpc)(.*)",
  ],
};
