import { NextResponse, type NextRequest } from "next/server";

import { SESSION_COOKIE } from "@ams/contracts";


const PUBLIC_PATHS = ["/sign-in", "/forgot-password", "/reset-password"];

const SIGNED_IN_REDIRECTS = new Set(["/sign-in", "/forgot-password", "/reset-password"]);

export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const hasSessionCookie = request.cookies.has(SESSION_COOKIE);

  if (!hasSessionCookie && !PUBLIC_PATHS.some((path) => pathname.startsWith(path))) {
    const signIn = new URL("/sign-in", request.url);
    signIn.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(signIn);
  }

  if (hasSessionCookie && SIGNED_IN_REDIRECTS.has(pathname) && pathname !== "/sign-in") {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|webp|ico)$).*)"],
};
