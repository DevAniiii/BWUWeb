import { cache } from "react";
import { cookies } from "next/headers";

import { SESSION_COOKIE, type SessionResponse } from "@ams/contracts";

const API_ORIGIN = (
  process.env.API_INTERNAL_URL ??
  process.env.API_ORIGIN ??
  "http://127.0.0.1:4000"
).replace(/\/+$/, "");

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

export async function getServerTheme(): Promise<string | null> {
  const cookieStore = await cookies();
  return cookieStore.get("ams_theme")?.value ?? null;
}

export async function getServerSidebarState(): Promise<"expanded" | "collapsed"> {
  const cookieStore = await cookies();
  return cookieStore.get("ams_sidebar")?.value === "collapsed" ? "collapsed" : "expanded";
}
