import { NextResponse, type NextRequest } from "next/server";

import { SESSION_COOKIE } from "@ams/contracts";

/**
 * Route protection — **for user experience only. This is not a security boundary.**
 *
 * Next.js 16 renamed the `middleware` convention to `proxy`; this file replaces
 * `middleware.ts` and the exported function follows the new name. The behaviour is
 * unchanged, and so is the warning above: Next's own documentation states that the
 * proxy "should not be used as a full session management or authorization solution".
 *
 * The check below is nothing more than "does a cookie with the session's name
 * exist?". It cannot be more than that, and it must not be relied on for
 * anything: the cookie is sent by the browser, so a user can delete it, forge it
 * or replay an expired one, and the middleware will happily let the request
 * through.
 *
 * **Every page's data is authorised on the server.** The API validates the
 * session against Redis on every request, applies the permission check for the
 * route, and re-checks resource scope in the service; the authenticated layout
 * re-reads the session and redirects when it is absent. Deleting this file would
 * make the product *slower to navigate* and no less secure.
 *
 * Its actual value is the avoided round trip: a signed-out visitor who follows a
 * bookmarked link is sent to the sign-in form immediately rather than after a
 * 401 from the API.
 */

/** Pages a signed-out visitor may reach. Everything else redirects to sign-in. */
const PUBLIC_PATHS = ["/sign-in", "/forgot-password", "/reset-password"];

/** Pages that are pointless once signed in. */
const SIGNED_IN_REDIRECTS = new Set(["/sign-in", "/forgot-password", "/reset-password"]);

export function proxy(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const hasSessionCookie = request.cookies.has(SESSION_COOKIE);

  if (!hasSessionCookie && !PUBLIC_PATHS.some((path) => pathname.startsWith(path))) {
    const signIn = new URL("/sign-in", request.url);
    // Preserve where the visitor was going so sign-in can return them there.
    signIn.searchParams.set("next", `${pathname}${search}`);
    return NextResponse.redirect(signIn);
  }

  /**
   * A signed-in visitor is sent to their portal — but never *away* from `/sign-in`.
   *
   * The proxy can only see whether a cookie is present, not whether the session behind it is
   * still valid. If it bounced `/sign-in` to `/dashboard` on cookie presence alone, a stale
   * cookie would produce an infinite redirect: this proxy sends the browser to the portal,
   * the portal's layout asks the API, the API rejects the session, and the layout sends the
   * browser back to `/sign-in` — which bounces it again.
   *
   * Rendering the sign-in form for a stale cookie is the cheap, correct resolution: the
   * person simply signs in again, and the loop cannot occur.
   */
  if (hasSessionCookie && SIGNED_IN_REDIRECTS.has(pathname) && pathname !== "/sign-in") {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return NextResponse.next();
}

export const config = {
  /**
   * Skip the API rewrite, Next's own assets, and static files: proxying those
   * through middleware would add a session check to requests that are not pages.
   */
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|webp|ico)$).*)"],
};
