import type { ReactNode } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { getServerSession } from "@/lib/api/server";
import { navSectionsForRole } from "@/lib/navigation";
import { Breadcrumbs } from "@/components/shell/breadcrumbs";
import { MobileNav } from "@/components/shell/mobile-nav";
import { NotificationMenu } from "@/components/shell/notification-menu";
import { SidebarLinkClient } from "@/components/shell/sidebar-link";
import { ThemeToggle } from "@/components/shell/theme-toggle";
import { UserMenu } from "@/components/shell/user-menu";

/**
 * The authenticated shell.
 *
 * ## Why the session is read on the server
 *
 * This is a Server Component, so the session is resolved before any HTML is sent. The
 * correct navigation for the account's role is therefore in the first frame — no flash
 * of a student sidebar for an administrator, and no client request before the shell can
 * paint.
 *
 * ## This is not a security boundary
 *
 * The redirect below is a usability affordance: it stops an unauthenticated visitor from
 * seeing an empty shell. **Every piece of data on every page is authorised by the API**,
 * which re-checks identity, permission and academic scope on each request. Defeating
 * this redirect would yield a shell and a page full of 401s.
 *
 * ## Layout
 *
 * A fixed rail plus a compact topbar, with the content column taking the remaining
 * width. The rail is absent below `md`, where a bottom bar takes over — a shrunk sidebar
 * is unusable on a phone, and the brief asks for a separate mobile interaction pattern
 * rather than a squeezed desktop one.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await getServerSession();

  /**
   * The redirect below is the usability affordance, not the boundary: the API refuses every
   * unauthenticated request regardless. See `proxy.ts` for why `/sign-in` deliberately does
   * not bounce a stale cookie back here, which would otherwise form a redirect loop.
   */
  if (!session) redirect("/sign-in");

  /**
   * A forced password change blocks the rest of the application. Enforcing it here
   * rather than only in the API means the user is not left clicking through pages that
   * will all refuse to load.
   */
  if (session.user.mustChangePassword) redirect("/change-password");

  const sections = navSectionsForRole(session.user.primaryRole);
  const initialsHome = session.user.primaryRole === "admin" ? "/admin" : session.user.primaryRole === "faculty" ? "/faculty" : "/dashboard";

  return (
    <div className="min-h-dvh bg-background">
      {/* Skip link: the first tab stop on every page, so a keyboard user does not have
          to traverse the entire navigation to reach the content. */}
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-[4px] focus:border focus:border-border-strong focus:bg-surface focus:px-3 focus:py-2 focus:text-[13px] focus:text-foreground"
      >
        Skip to content
      </a>

      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-[228px] shrink-0 flex-col border-r border-border bg-surface md:flex">
          <div className="flex h-[52px] shrink-0 items-center border-b border-border px-4">
            <Link href={initialsHome} className="focus-ring rounded-[3px]">
              <span className="text-[13px] font-semibold tracking-tight text-foreground">
                Academic
              </span>
              <span className="text-[13px] text-muted-foreground"> Management</span>
            </Link>
          </div>

          <nav aria-label="Primary" className="flex-1 overflow-y-auto px-2 py-3">
            {sections.map((section) => (
              <div key={section.label} className="mb-4 last:mb-0">
                <p className="px-2 pb-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                  {section.label}
                </p>
                <ul className="space-y-px">
                  {section.items.map((item) => (
                    <li key={item.href}>
                      <SidebarLinkClient href={item.href} label={item.label} iconName={item.iconName} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>

          <div className="shrink-0 border-t border-border px-4 py-3">
            <p
              className="truncate text-[11px] text-muted-foreground"
              title={session.user.email ?? undefined}
            >
              {session.user.email ?? "Signed in"}
            </p>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex h-[52px] items-center justify-between gap-3 border-b border-border bg-surface px-4 md:px-6">
            <Breadcrumbs />

            <div className="flex items-center gap-1">
              <NotificationMenu unreadCount={0} />
              <ThemeToggle />
              <UserMenu user={session.user} />
            </div>
          </header>

          <main
            id="main"
            className="mx-auto w-full max-w-[1180px] flex-1 px-4 py-5 pb-[calc(52px+env(safe-area-inset-bottom)+16px)] md:px-6 md:py-6 md:pb-8"
          >
            {children}
          </main>
        </div>
      </div>

      <MobileNav sections={sections} />
    </div>
  );
}