"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import type { NavSection } from "@/lib/navigation";
import { isActiveRoute } from "@/lib/navigation";
import { NavIcon } from "./nav-icon";
import { cn } from "@ams/ui";

/**
 * The mobile bottom bar.
 *
 * A separate interaction pattern rather than a shrunken sidebar, because a 44-pixel
 * touch target and a hover state are different problems. Up to five destinations get a
 * direct button; everything else lives in the "More" sheet, which reuses the same
 * navigation data so a route cannot be reachable on desktop and missing on a phone.
 *
 * The bar is fixed and the content column carries matching bottom padding, so the last
 * row of a table is never hidden behind it.
 */
export function MobileNav({ sections }: { readonly sections: readonly NavSection[] }) {
  const pathname = usePathname();
  const items = sections.flatMap((section) => section.items);
  const primary = items.filter((item) => item.mobilePrimary).slice(0, 4);
  const secondary = items.filter((item) => !primary.includes(item));

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/98 backdrop-blur-none md:hidden"
    >
      <ul className="flex items-stretch">
        {primary.map((item) => {
          const active = isActiveRoute(pathname, item.href);
          return (
            <li key={item.href} className="flex-1">
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "focus-ring flex min-h-[52px] flex-col items-center justify-center gap-1 px-1 py-2 text-[10px]",
                  active ? "text-accent" : "text-muted-foreground",
                )}
              >
                <NavIcon name={item.iconName} className="size-[18px]" />
                <span className="truncate">{item.label}</span>
              </Link>
            </li>
          );
        })}

        {secondary.length > 0 ? (
          <li className="flex-1">
            <MoreSheet items={secondary} />
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

/** The overflow sheet. A plain `<details>` keeps it keyboard-operable without JS state. */
function MoreSheet({
  items,
}: {
  readonly items: ReadonlyArray<{ href: string; label: string; description: string; iconName: import("@/lib/navigation").NavIconName }>;
}) {
  return (
    <details className="group relative">
      <summary
        className="focus-ring flex min-h-[52px] cursor-pointer list-none flex-col items-center justify-center gap-1 px-1 py-2 text-[10px] text-muted-foreground marker:hidden"
        aria-label="More destinations"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true" className="size-[18px] fill-current">
          <circle cx="4" cy="10" r="1.6" />
          <circle cx="10" cy="10" r="1.6" />
          <circle cx="16" cy="10" r="1.6" />
        </svg>
        <span>More</span>
      </summary>

      <div className="absolute bottom-full right-0 mb-1 w-[262px] rounded-[6px] border border-border bg-surface p-1.5 shadow-[var(--shadow-overlay)]">
        <ul>
          {items.map((item) => {
              return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="focus-ring flex items-start gap-2.5 rounded-[3px] px-2 py-2 hover:bg-surface-raised"
                >
                  <NavIcon name={item.iconName} className="mt-[1px] size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0">
                    <span className="block text-[13px] text-foreground">{item.label}</span>
                    <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
                      {item.description}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}