import type { ReactNode } from "react";

import { cn } from "@ams/ui";

/**
 * PageHeader — the title row every page opens with.
 *
 * The brief asks for a page header *row* (title + context + actions) rather than a
 * hero banner, and this is that row. It renders no hook and no state, so a server
 * component and a client view can both use it.
 *
 * `meta` is where a page puts its own controls — a term selector, a status legend,
 * a print action — so that the header stays a layout and not a component with
 * thirty props. Pages are still free to put a filter bar underneath; the header
 * does not try to be the whole page chrome.
 */
export interface PageHeaderProps {
  readonly title: string;
  readonly subtitle?: ReactNode;
  readonly actions?: ReactNode;
  readonly meta?: ReactNode;
  readonly className?: string;
}

export function PageHeader({ title, subtitle, actions, meta, className }: PageHeaderProps) {
  return (
    <header className={cn("flex flex-col gap-3", className)}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 data-page-title className="text-title text-foreground">
            {title}
          </h1>
          {subtitle ? (
            <p className="max-w-prose text-sm text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        {actions ? (
          <div data-print="hide" className="flex flex-wrap items-center gap-2">
            {actions}
          </div>
        ) : null}
      </div>
      {meta}
    </header>
  );
}
