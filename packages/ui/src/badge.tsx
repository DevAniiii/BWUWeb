import { cva, type VariantProps } from "class-variance-authority";
import type { ReactNode } from "react";

import { cn } from "./lib/cn.js";

/**
 * Badge.
 *
 * Outline by default and never a filled pill: in a dense administrative surface a
 * row of saturated lozenges competes with the data. The `tone` prop maps onto the
 * semantic palette, and `glyph` lets a caller attach a shape so the meaning does
 * not depend on hue — the brief forbids colour-only status, and a badge is exactly
 * where that rule is easiest to break.
 */
const badgeVariants = cva(
  [
    "inline-flex items-center gap-1 rounded-sm border px-1.5 py-px",
    "text-2xs font-medium tracking-wide uppercase whitespace-nowrap",
  ],
  {
    variants: {
      tone: {
        neutral: "border-border-strong text-muted-foreground",
        accent: "border-accent/35 text-accent",
        sufficient: "border-status-sufficient/35 text-status-sufficient",
        warning: "border-status-warning/40 text-status-warning",
        short: "border-status-short/40 text-status-short",
        outline: "border-border-strong text-foreground",
      },
      filled: {
        true: "",
        false: "",
      },
    },
    compoundVariants: [
      { tone: "sufficient", filled: true, class: "border-transparent bg-status-sufficient/12" },
      { tone: "warning", filled: true, class: "border-transparent bg-status-warning/14" },
      { tone: "short", filled: true, class: "border-transparent bg-status-short/12" },
      { tone: "accent", filled: true, class: "border-transparent bg-accent/12" },
      { tone: "neutral", filled: true, class: "border-transparent bg-foreground/[0.06]" },
      { tone: "outline", filled: true, class: "border-transparent bg-foreground/[0.06]" },
    ],
    defaultVariants: { tone: "neutral", filled: false },
  },
);

export interface BadgeProps extends VariantProps<typeof badgeVariants> {
  /** Optional leading shape; keeps the meaning legible without colour. */
  readonly glyph?: ReactNode;
  readonly className?: string;
  readonly children: ReactNode;
  readonly title?: string;
}

export function Badge({ tone, filled, glyph, className, children, title }: BadgeProps) {
  return (
    <span className={cn(badgeVariants({ tone, filled }), className)} title={title}>
      {glyph ? (
        <span className="inline-flex shrink-0" aria-hidden="true">
          {glyph}
        </span>
      ) : null}
      {children}
    </span>
  );
}
