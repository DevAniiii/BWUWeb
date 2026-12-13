import { Inbox } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "./lib/cn.js";

/**
 * EmptyState — icon, one line of explanation, optional action.
 *
 * Deliberately not an illustration. An empty roster is not an occasion for
 * brand expression; it is a moment where the user needs to know either that
 * nothing has happened yet or that their filters excluded everything, and what
 * they can do next. The explanation is required so this component cannot be used
 * to render a blank region with a decorative graphic.
 */
export interface EmptyStateProps {
  readonly icon?: ReactNode;
  readonly title: string;
  readonly explanation: string;
  readonly action?: ReactNode;
  readonly className?: string;
  /** `compact` is for an empty table body; `block` for a whole page section. */
  readonly variant?: "compact" | "block";
}

export function EmptyState({
  icon,
  title,
  explanation,
  action,
  className,
  variant = "block",
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-2 text-center",
        variant === "block" ? "px-6 py-14" : "px-6 py-10",
        className,
      )}
    >
      <span className="text-muted-foreground" aria-hidden="true">
        {icon ?? <Inbox className="size-5" />}
      </span>
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="max-w-md text-xs text-muted-foreground">{explanation}</p>
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
