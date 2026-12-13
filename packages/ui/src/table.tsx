import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from "react";

import { cn } from "./lib/cn.js";

/**
 * Table primitives.
 *
 * These are presentation only — real `<table>`, `<thead>`, `<th scope="col">`,
 * `<tbody>` markup, because the accessibility of a data table depends on the
 * browser's own table semantics and on `scope` being correct. No ARIA grid roles
 * are used: a `role="grid"` would opt out of the native table navigation that
 * screen readers already implement well for read-only data.
 *
 * Density is a variant rather than a per-call className so the whole product has
 * one row height. `numeric` right-aligns a cell and switches it to tabular
 * figures, which is what makes a column of percentages scannable.
 *
 * The engine (TanStack Table v9) supplies rows and cells; see `data-table.tsx`.
 */

export type TableDensity = "compact" | "default";

export interface TableProps extends HTMLAttributes<HTMLTableElement> {
  readonly density?: TableDensity;
  /** Wraps the table in a horizontally scrollable region. Default true. */
  readonly scroll?: boolean;
  readonly containerClassName?: string;
}

/**
 * A scroll container is required rather than optional in practice: an
 * administrative table with nine columns cannot compress below about 900px, and
 * without `overflow-x` the page itself would scroll sideways.
 */
export function Table({
  className,
  density = "compact",
  scroll = true,
  containerClassName,
  ...props
}: TableProps) {
  const table = (
    <table
      data-density={density}
      className={cn("w-full border-collapse text-sm", className)}
      {...props}
    />
  );
  if (!scroll) return table;
  return <div className={cn("w-full overflow-x-auto", containerClassName)}>{table}</div>;
}

export interface TableHeaderProps extends HTMLAttributes<HTMLTableSectionElement> {
  /** Sticky headers keep the column meaning visible while scrolling a long list. */
  readonly sticky?: boolean;
}

export function TableHeader({ className, sticky = true, ...props }: TableHeaderProps) {
  return (
    <thead
      className={cn(
        "[&_tr]:border-b [&_tr]:border-border",
        sticky && "sticky top-0 z-10 bg-surface",
        className,
      )}
      {...props}
    />
  );
}

export function TableBody({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />;
}

export function TableFooter({ className, ...props }: HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tfoot
      className={cn("border-t border-border bg-foreground/[0.02] font-medium", className)}
      {...props}
    />
  );
}

export interface TableRowProps extends HTMLAttributes<HTMLTableRowElement> {
  /** Zebra striping is off by default: hairline rules are enough in a dense grid. */
  readonly zebra?: boolean;
  readonly interactive?: boolean;
}

export function TableRow({
  className,
  zebra = false,
  interactive = false,
  ...props
}: TableRowProps) {
  return (
    <tr
      className={cn(
        "border-b border-border",
        zebra && "even:bg-foreground/[0.015]",
        interactive &&
          "transition-colors duration-[120ms] ease-out hover:bg-foreground/[0.03] motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}

export interface TableHeadProps extends ThHTMLAttributes<HTMLTableCellElement> {
  readonly numeric?: boolean;
  readonly width?: string;
}

export function TableHead({ className, numeric = false, width, ...props }: TableHeadProps) {
  return (
    <th
      scope="col"
      style={width ? { width } : undefined}
      className={cn(
        "h-8 px-3 text-left align-middle text-2xs font-medium tracking-wide text-muted-foreground uppercase",
        numeric && "text-right tabular-nums",
        className,
      )}
      {...props}
    />
  );
}

export interface TableCellProps extends TdHTMLAttributes<HTMLTableCellElement> {
  readonly numeric?: boolean;
  /** Monospace + tabular figures for identifiers and marks. */
  readonly mono?: boolean;
  /** Height of the row this cell belongs to. Set on cells to stay browser-safe. */
  readonly density?: TableDensity;
}

export function TableCell({
  className,
  numeric = false,
  mono = false,
  density = "compact",
  ...props
}: TableCellProps) {
  return (
    <td
      className={cn(
        "align-middle",
        density === "compact" ? "h-9" : "h-11",
        "py-0",
        numeric ? "px-3 text-right tabular-nums" : "px-3",
        mono && "font-mono text-xs",
        className,
      )}
      {...props}
    />
  );
}

export function TableCaption({ className, ...props }: HTMLAttributes<HTMLTableCaptionElement>) {
  return (
    <caption className={cn("px-3 py-2 text-left text-xs text-muted-foreground", className)} {...props} />
  );
}
