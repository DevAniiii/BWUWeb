import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";

import { getServerSession, getServerTheme } from "@/lib/api/server";
import { isThemePreference, THEME_INIT_SCRIPT, type ThemePreference } from "@/lib/theme";
import { Providers } from "./providers";

import "./globals.css";

/**
 * The root layout.
 *
 * Three things happen here and nowhere else: the fonts are attached, the theme is
 * resolved before the first paint, and the session is read once on the server so
 * the shell does not have to fetch it again on the client.
 */

const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? "Academic Management System";

export const metadata: Metadata = {
  title: {
    default: APP_NAME,
    template: `%s · ${APP_NAME}`,
  },
  description:
    "Attendance, internal assessment and academic records for students, faculty and administrators.",
  applicationName: APP_NAME,
  // An authenticated institutional system must never appear in a search index.
  robots: { index: false, follow: false, nocache: true },
  formatDetection: { telephone: false, email: false, address: false },
  referrer: "strict-origin-when-cross-origin",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#fbfbfa" },
    { media: "(prefers-color-scheme: dark)", color: "#0f0f10" },
  ],
};

/**
 * The session is a cookie, so every route is request-dependent. Declaring that
 * explicitly avoids a build-time prerender that would only be discarded at
 * request time.
 */
export const dynamic = "force-dynamic";

export default async function RootLayout({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  const [session, themeCookie] = await Promise.all([getServerSession(), getServerTheme()]);
  const initialTheme: ThemePreference = isThemePreference(themeCookie) ? themeCookie : "system";

  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${GeistSans.variable} ${GeistMono.variable}`}
    >
      <head>
        {/*
          Runs before the first paint so `<html class="dark">` is already set and
          there is no flash of the wrong theme.

          This is the application's only `dangerouslySetInnerHTML`. It is safe by
          construction: the injected value is a compile-time constant from
          `lib/theme.ts`, not data from the API or from a user. Nothing rendered
          from an API payload ever uses `dangerouslySetInnerHTML` — see the
          announcements detail view, which renders the body as text.
        */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        <Providers initialSession={session} initialTheme={initialTheme}>
          {children}
        </Providers>
      </body>
    </html>
  );
}
