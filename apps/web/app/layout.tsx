import type { Metadata, Viewport } from "next";
import { GeistMono } from "geist/font/mono";
import { GeistSans } from "geist/font/sans";

import { getServerSession, getServerTheme } from "@/lib/api/server";
import { isThemePreference, THEME_INIT_SCRIPT, type ThemePreference } from "@/lib/theme";
import { Providers } from "./providers";

import "./globals.css";


const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME ?? "Academic Management System";

export const metadata: Metadata = {
  title: {
    default: APP_NAME,
    template: `%s · ${APP_NAME}`,
  },
  description:
    "Attendance, internal assessment and academic records for students, faculty and administrators.",
  applicationName: APP_NAME,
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
