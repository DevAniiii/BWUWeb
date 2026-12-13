"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronRight } from "lucide-react";

import { breadcrumbsFor } from "@/lib/navigation";

/**
 * Breadcrumb derived from the route.
 *
 * The trail is generated from the pathname rather than passed in as props, so a
 * page cannot forget to describe itself and the labels stay in one place
 * (`lib/navigation.ts`). The final crumb is rendered as text with `aria-current`,
 * not as a link to the page the user is already on.
 */
export function Breadcrumbs() {
  const pathname = usePathname();
  const crumbs = breadcrumbsFor(pathname);

  /**
   * The portal root is derived from the path, not hard-coded: a faculty member on
   * `/faculty/attendance` should see "Teaching" and link back to `/faculty`, not a
   * "Student portal" that would take them somewhere their role has no data.
   */
  const portal = pathname.startsWith("/admin")
    ? { label: "Administration", href: "/admin" }
    : pathname.startsWith("/faculty")
      ? { label: "Teaching", href: "/faculty" }
      : { label: "Student portal", href: "/dashboard" };

  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex items-center gap-1 text-sm">
        <li className="hidden shrink-0 sm:block">
          <Link
            href={portal.href}
            className="text-muted-foreground transition-colors duration-[120ms] hover:text-foreground motion-reduce:transition-none"
          >
            {portal.label}
          </Link>
        </li>
        {crumbs.map((crumb, index) => {
          const isLast = index === crumbs.length - 1;
          return (
            <li key={crumb.href} className="flex min-w-0 items-center gap-1">
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              {isLast ? (
                <span aria-current="page" className="truncate font-medium text-foreground">
                  {crumb.label}
                </span>
              ) : (
                <Link
                  href={crumb.href}
                  className="truncate text-muted-foreground transition-colors duration-[120ms] hover:text-foreground motion-reduce:transition-none"
                >
                  {crumb.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
