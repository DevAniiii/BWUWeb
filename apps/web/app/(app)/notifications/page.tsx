"use client";

import { useState } from "react";
import Link from "next/link";

import type { NotificationDto } from "@ams/contracts";
import { Badge, Button, EmptyState, Pagination, Skeleton, cn } from "@ams/ui";

import { PageHeader } from "@/components/shell/page-header";
import { QueryErrorState } from "@/components/states/query-error";
import { useMarkNotificationsRead, useNotifications, useUnreadCount } from "@/lib/query/hooks";
import { formatRelative } from "@/lib/format";

/**
 * Notifications.
 *
 * Durable records, polled rather than pushed. The brief allows ordinary fetching unless a
 * demonstrated requirement justifies Server-Sent Events or WebSockets; a student
 * checking their marks is not a real-time interaction, and a persistent connection per
 * user would be infrastructure added for its own sake.
 *
 * An unread notification is marked by a leading dot *and* a heavier title, so the state is
 * not carried by colour alone.
 */
export default function NotificationsPage() {
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const feed = useNotifications({ page, pageSize: 25, unreadOnly });
  const unread = useUnreadCount();
  const markRead = useMarkNotificationsRead();

  if (feed.isPending) return <Skeleton className="h-[300px] w-full rounded-[6px]" />;
  if (feed.isError) {
    return (
      <QueryErrorState
        error={feed.error}
        onRetry={() => void feed.refetch()}
        title="Notifications could not be loaded"
      />
    );
  }

  const items = feed.data.data;
  const unreadCount = unread.data?.unread ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Notifications"
        subtitle="Publication, correction and attendance alerts."
        meta={unreadCount > 0 ? <span>{unreadCount} unread</span> : null}
        actions={
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={unreadOnly}
              onClick={() => {
                setUnreadOnly((current) => !current);
                setPage(1);
              }}
            >
              {unreadOnly ? "Showing unread" : "Unread only"}
            </Button>
            {unreadCount > 0 ? (
              <Button variant="secondary" size="sm" loading={markRead.isPending} onClick={() => markRead.mutate(undefined)}>
                Mark all read
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="rounded-[6px] border border-border bg-surface">
        {items.length === 0 ? (
          <EmptyState
            title={unreadOnly ? "Nothing unread" : "No notifications"}
            explanation={
              unreadOnly
                ? "You have read everything. Turn off the unread filter to see the full history."
                : "Alerts appear here when results are published or your attendance needs attention."
            }
          />
        ) : (
          <ul className="divide-y divide-border">
            {items.map((notification) => (
              <NotificationRow
                key={notification.id}
                notification={notification}
                onRead={() => markRead.mutate([notification.id])}
              />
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
          itemLabel="notifications"
          onPageChange={setPage}
        />
      ) : null}
    </div>
  );
}

function NotificationRow({
  notification,
  onRead,
}: {
  readonly notification: NotificationDto;
  readonly onRead: () => void;
}) {
  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "mt-[6px] size-1.5 shrink-0 rounded-full",
          notification.read ? "bg-transparent" : "bg-accent",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span
            className={cn(
              "text-[13px]",
              notification.read ? "text-foreground" : "font-medium text-foreground",
            )}
          >
            {notification.title}
          </span>
          {notification.priority === "high" ? (
            <Badge tone="warning" glyph="!">
              important
            </Badge>
          ) : null}
          {!notification.read ? <span className="sr-only">Unread</span> : null}
        </span>
        <span className="mt-0.5 block text-[12px] leading-relaxed text-muted-foreground">
          {notification.body}
        </span>
        <span className="mt-1 block text-[10.5px] text-muted-foreground">
          {formatRelative(notification.createdAt)}
        </span>
      </span>
    </>
  );

  return (
    <li>
      {notification.link ? (
        <Link
          href={notification.link}
          onClick={onRead}
          className="focus-ring flex items-start gap-2.5 px-4 py-3 hover:bg-surface-raised/50"
        >
          {content}
        </Link>
      ) : (
        <div className="flex items-start gap-2.5 px-4 py-3">
          {content}
          {!notification.read ? (
            <button
              type="button"
              onClick={onRead}
              className="focus-ring shrink-0 rounded-[3px] text-[11px] text-muted-foreground hover:text-foreground hover:underline"
            >
              Mark read
            </button>
          ) : null}
        </div>
      )}
    </li>
  );
}
