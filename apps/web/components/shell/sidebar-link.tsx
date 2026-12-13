"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import type { NavIconName, NavSection } from "@/lib/navigation";
import { isActiveRoute } from "@/lib/navigation";
import { NavIcon } from "./nav-icon";
import { cn } from "@ams/ui";

/**
 * A sidebar navigation link.
 *
 * The active state is a two-pixel accent bar on the leading edge plus a slightly raised
 * background — a marker, not a filled pill. `aria-current="page"` carries the same
 * information for assistive technology, so the state is never conveyed by colour alone.
 *
 * Icons are muted and only take the accent colour when active. A rail of multi-coloured
 * icons is the visual signature of a template, and it makes every destination look
 * equally urgent.
 */
export function SidebarLinkClient({
  href,
  label,
  iconName,
}: {
  readonly href: string;
  readonly label: string;
  readonly iconName: NavIconName;
}) {
  const pathname = usePathname();
  const active = isActiveRoute(pathname, href);

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "focus-ring group relative flex items-center gap-2.5 rounded-[3px] py-[7px] pl-3 pr-2 text-[13px] transition-colors",
        active
          ? "bg-surface-raised font-medium text-foreground"
          : "text-muted-foreground hover:bg-surface-raised/60 hover:text-foreground",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "absolute left-0 top-1/2 h-[14px] w-[2px] -translate-y-1/2 rounded-full",
          active ? "bg-accent opacity-100" : "opacity-0",
        )}
      />
      <NavIcon
        name={iconName}
        className={cn("size-4 shrink-0", active ? "text-accent" : "text-muted-foreground")}
      />
      <span className="truncate">{label}</span>
    </Link>
  );
}

export type { NavSection };