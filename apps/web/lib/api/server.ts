import { cache } from "react";
import { cookies } from "next/headers";

import { SESSION_COOKIE, type SessionResponse } from "@ams/contracts";

/**
 * Reads the session on the server.
 *
 * The browser talks to the API through the Next rewrite, but a server component
 * cannot use a relative URL, so this is the one place that addresses the API
 * origin directly. The incoming `Cookie` header is forwarded verbatim, which is
 * what makes the call authenticated.
 *
 * A failure of any kind — no cookie, a 401, the API being down — resolves to
 * `null`. A server component must render *something*, and the shell's job on a
 * missing session is a redirect, which is the same outcome for all three cases.
 *
 * Wrapped in React's `cache()` so the layout and any nested server component
 * share one request per render pass rather than issuing one each.
 */
const API_ORIGIN = process.env.API_ORIGIN ?? "http://127.0.0.1:4000";

export const getServerSession = cache(async (): Promise<SessionResponse | null> => {
  const cookieStore = await cookies();
  const cookieHeader = cookieStore.toString();

  if (!cookieHeader.includes(SESSION_COOKIE)) return null;

  try {
    const response = await fetch(`${API_ORIGIN}/api/v1/auth/session`, {
      headers: { accept: "application/json", cookie: cookieHeader },
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { data?: SessionResponse };
    return body.data ?? null;
  } catch {
    return null;
  }
});

/** The theme cookie, read on the server so the first paint matches the toggle. */
export async function getServerTheme(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get("ams_theme")?.value ?? null;
}

/** The sidebar collapse state, read on the server so the rail does not jump. */
export async function getServerSidebarState(): Promise<"expanded" | "collapsed"> {
  const cookieStore = await cookies();
  return cookieStore.get("ams_sidebar")?.value === "collapsed" ? "collapsed" : "expanded";
}
