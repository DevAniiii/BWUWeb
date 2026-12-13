"use client";

import {
  stockFeatures,
  useTable,
  type ColumnDef,
  type RowData,
} from "@tanstack/react-table";
import { CircleExclamationPoint, Inbox } from "lucide-react";
import { useMemo, type ReactNode } from "react";

import { Button } from "./button.js";
import { EmptyState } from "./empty-state.js";
import { Skeleton } from "./skeleton.js";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  type TableDensity,
} from "./table.js";
import { cn } from "./lib/cn.js";


export interface ColumnMetaOptions {
  readonly numeric?: boolean;
  readonly mono?: boolean;
  readonly className?: string;
}

function metaOf(columnDef: { meta?: unknown }): ColumnMetaOptions {
  return (columnDef.meta ?? {});
}

export interface DataTableProps<TData extends RowData> {
  readonly columns: ReadonlyArray<ColumnDef<typeof stockFeatures, TData>>;
  readonly data: readonly TData[];
  readonly getRowId?: (row: TData, index: number) => string;
  readonly caption: string;
  readonly isLoading?: boolean;
  readonly isFetching?: boolean;
  readonly error?: { message: string } | null;
  readonly onRetry?: () => void;
  readonly emptyTitle?: string;
  readonly emptyExplanation?: string;
  readonly emptyAction?: ReactNode;
  readonly skeletonRows?: number;
  readonly density?: TableDensity;
  readonly className?: string;
  readonly rowActions?: (row: TData) => ReactNode;
  readonly interactiveRows?: boolean;
}

export function DataTable<TData extends RowData>({
  columns,
  data,
  getRowId,
  caption,
  isLoading = false,
  isFetching = false,
  error = null,
  onRetry,
  emptyTitle = "Nothing to show",
  emptyExplanation = "There are no records matching the current filters.",
  emptyAction,
  skeletonRows = 6,
  density = "compact",
  className,
  rowActions,
  interactiveRows = false,
}: DataTableProps<TData>) {
  const table = useTable({
    features: stockFeatures,
    columns,
    data,
    ...(getRowId ? { getRowId } : {}),
  });

  const headerGroups = table.getHeaderGroups();
  const rows = table.getRowModel().rows;
  const columnCount = useMemo(
    () => headerGroups[0]?.headers.length ?? columns.length,
    [headerGroups, columns.length],
  );

  if (error) {
    return (
      <div className={cn("flex flex-col items-start gap-3 px-4 py-8", className)}>
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <CircleExclamationPoint className="size-4 text-status-short" aria-hidden="true" />
          <span>This table could not be loaded</span>
        </div>
        <p className="max-w-prose text-xs text-muted-foreground">{error.message}</p>
        {onRetry ? (
          <Button size="sm" variant="secondary" onClick={onRetry}>
            Try again
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div aria-live="polite" aria-busy={isLoading || isFetching} className={className}>
      <Table density={density}>
        <TableCaption>
          {caption}
          {isFetching && !isLoading ? " · updating…" : ""}
        </TableCaption>
        <TableHeader>
          {headerGroups.map((headerGroup) => (
            <TableRow key={headerGroup.id} className="hover:bg-transparent">
              {headerGroup.headers.map((header) => {
                const meta = metaOf(header.column.columnDef);
                return (
                  <TableHead key={header.id} numeric={meta.numeric === true}>
                    {header.isPlaceholder ? null : <table.FlexRender header={header} />}
                  </TableHead>
                );
              })}
              {rowActions ? <TableHead className="w-10" aria-label="Row actions" /> : null}
            </TableRow>
          ))}
        </TableHeader>

        <TableBody>
          {isLoading
            ? Array.from({ length: skeletonRows }, (_, rowIndex) => (
                <TableRow key={`skeleton-${String(rowIndex)}`} className="hover:bg-transparent">
                  {Array.from({ length: columnCount }, (_, cellIndex) => (
                    <TableCell key={`skeleton-${String(rowIndex)}-${String(cellIndex)}`}>
                      <Skeleton
                        className={
                          cellIndex === 0 ? "w-40" : cellIndex === columnCount - 1 ? "w-14" : "w-20"
                        }
                      />
                    </TableCell>
                  ))}
                  {rowActions ? (
                    <TableCell>
                      <Skeleton className="w-6" />
                    </TableCell>
                  ) : null}
                </TableRow>
              ))
            : null}

          {!isLoading && rows.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columnCount + (rowActions ? 1 : 0)} className="p-0">
                <EmptyState
                  icon={<Inbox className="size-5" />}
                  title={emptyTitle}
                  explanation={emptyExplanation}
                  {...(emptyAction ? { action: emptyAction } : {})}
                  variant="compact"
                />
              </TableCell>
            </TableRow>
          ) : null}

          {!isLoading
            ? rows.map((row) => (
                <TableRow key={row.id} interactive={interactiveRows}>
                  {row.getAllCells().map((cell) => {
                    const meta = metaOf(cell.column.columnDef);
                    return (
                      <TableCell
                        key={cell.id}
                        numeric={meta.numeric === true}
                        mono={meta.mono === true}
                        density={density}
                        className={meta.className}
                      >
                        <table.FlexRender cell={cell} />
                      </TableCell>
                    );
                  })}
                  {rowActions ? (
                    <TableCell density={density} className="text-right">
                      {rowActions(row.original)}
                    </TableCell>
                  ) : null}
                </TableRow>
              ))
            : null}
        </TableBody>
      </Table>
    </div>
  );
}
