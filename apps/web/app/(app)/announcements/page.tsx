"use client";

import { useState } from "react";

import type { AnnouncementDto } from "@ams/contracts";
import { Badge, Button, EmptyState, Pagination, Skeleton, cn } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useAnnouncements, useMarkAnnouncementRead } from "@/lib/query/hooks";
import { formatDateTime } from "@/lib/format";

/**
 * Announcements.
 *
 * Rendered as a bordered list, not cards: an announcement is text, and a card grid would
 * give a one-line notice the same visual weight as a three-paragraph timetable change.
 *
 * The body is rendered as **text with preserved line breaks**, never as HTML. An
 * announcement is authored by an administrator, but "trusted author" is not a security
 * boundary — an account can be compromised, and `dangerouslySetInnerHTML` on a field a
 * user can write is a stored-XSS primitive. React escapes text nodes, so this is safe by
 * construction rather than by review.
 */
export default function AnnouncementsPage() {
  const [page, setPage] = useState(1);
  const feed = useAnnouncements({ page, pageSize: 20 });
  const markRead = useMarkAnnouncementRead();
  const [open, setOpen] = useState<string | null>(null);

  if (feed.isPending) return <Skeleton className="h-[300px] w-full rounded-[6px]" />;
  if (feed.isError) {
    return (
      <QueryErrorState
        error={feed.error}
        onRetry={() => void feed.refetch()}
        title="Announcements could not be loaded"
      />
    );
  }

  const items = feed.data.data;

  return (
    <div className="space-y-5">
      <PageHeader title="Announcements" subtitle="Notices published to you by the institution." />

      <div className="rounded-[6px] border border-border bg-surface">
        {items.length === 0 ? (
          <EmptyState
            title="No announcements"
            explanation="Nothing has been published to your role or academic scope recently."
          />
        ) : (
          <ul className="divide-y divide-border">
            {items.map((announcement) => (
              <li key={announcement.id}>
                <button
                  type="button"
                  onClick={() => {
                    setOpen((current) => (current === announcement.id ? null : announcement.id));
                    // Marked read on open, not on load: "read" should mean the user
                    // actually looked at it.
                    if (announcement.read !== true) {
                      markRead.mutate([announcement.id]);
                    }
                  }}
                  aria-expanded={open === announcement.id}
                  className="focus-ring flex w-full items-start justify-between gap-3 px-4 py-3 text-left hover:bg-surface-raised/50"
                >
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      {announcement.priority !== "normal" ? (
                        <Badge tone={announcement.priority === "urgent" ? "short" : "warning"} glyph="!">
                          {announcement.priority}
                        </Badge>
                      ) : null}
                      {announcement.pinned ? (
                        <Badge tone="neutral" glyph="↑">
                          pinned
                        </Badge>
                      ) : null}
                      <span
                        className={cn(
                          "truncate text-[13px]",
                          announcement.read === false ? "font-medium text-foreground" : "text-foreground",
                        )}
                      >
                        {announcement.title}
                      </span>
                    </span>
                    <span className="mt-0.5 block text-[11px] text-muted-foreground">
                      {announcement.publishedAt ? formatDateTime(announcement.publishedAt) : "Not published"}
                      {announcement.scope ? ` · ${announcement.scope.name}` : ""}
                    </span>
                  </span>
                </button>

                {open === announcement.id ? (
                  <div className="border-t border-border/60 px-4 py-3">
                    <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground">
                      {announcement.body}
                    </p>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      {feed.data.pagination.totalPages > 1 ? (
        <Pagination
          page={feed.data.pagination.page}
          pageSize={feed.data.pagination.pageSize}
          total={feed.data.pagination.total}
          totalPages={feed.data.pagination.totalPages}
          itemLabel="announcements"
          onPageChange={setPage}
        />
      ) : null}
    </div>
  );
}

export type { AnnouncementDto };
