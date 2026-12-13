"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";

import { Select } from "./select.js";
import { cn } from "./lib/cn.js";

/**
 * Pagination for a server-paginated collection.
 *
 * The component is told the page, the size and the total; it never derives the
 * collection locally. The summary sentence ("Showing 26–50 of 214") is the
 * accessible label for the whole control group as well as being visible text:
 * "page 2 of 9" alone does not tell a screen-reader user how much they are
 * looking at, and the range is the number people actually quote to each other.
 */
export interface PaginationProps {
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly totalPages: number;
  readonly onPageChange: (page: number) => void;
  readonly onPageSizeChange?: (pageSize: number) => void;
  readonly pageSizeOptions?: readonly number[];
  /** Plural noun for the summary, e.g. "sessions". */
  readonly itemLabel?: string;
  readonly disabled?: boolean;
  readonly className?: string;
}

const DEFAULT_PAGE_SIZES = [10, 25, 50, 100] as const;

export function Pagination({
  page,
  pageSize,
  total,
  totalPages,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = DEFAULT_PAGE_SIZES,
  itemLabel = "records",
  disabled = false,
  className,
}: PaginationProps) {
  const first = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const last = total === 0 ? 0 : Math.min(page * pageSize, total);
  const safeTotalPages = Math.max(1, totalPages);

  return (
    <nav
      aria-label={`Pagination for ${itemLabel}`}
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 border-t border-border px-3 py-2",
        className,
      )}
    >
      <p className="text-xs text-muted-foreground">
        {total === 0
          ? `No ${itemLabel}`
          : `Showing ${String(first)}–${String(last)} of ${String(total)} ${itemLabel}`}
      </p>

      <div className="flex items-center gap-3">
        {onPageSizeChange ? (
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Rows</span>
            <Select
              aria-label="Rows per page"
              value={String(pageSize)}
              onValueChange={(value) => {
                onPageSizeChange(Number(value));
              }}
              className="h-7 w-[4.5rem]"
              options={pageSizeOptions.map((size) => ({
                value: String(size),
                label: String(size),
              }))}
              disabled={disabled}
            />
          </div>
        ) : null}

        <p className="text-xs text-muted-foreground tabular-nums">
          Page {page} of {safeTotalPages}
        </p>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous page"
            disabled={disabled || page <= 1}
            onClick={() => {
              onPageChange(page - 1);
            }}
            className="inline-flex size-7 items-center justify-center rounded-sm border border-border-strong text-foreground transition-colors duration-[120ms] hover:bg-foreground/[0.05] disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none"
          >
            <ChevronLeft className="size-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Next page"
            disabled={disabled || page >= safeTotalPages}
            onClick={() => {
              onPageChange(page + 1);
            }}
            className="inline-flex size-7 items-center justify-center rounded-sm border border-border-strong text-foreground transition-colors duration-[120ms] hover:bg-foreground/[0.05] disabled:pointer-events-none disabled:opacity-45 motion-reduce:transition-none"
          >
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </nav>
  );
}
