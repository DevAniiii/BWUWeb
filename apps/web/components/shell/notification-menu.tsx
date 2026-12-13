"use client";

import Link from "next/link";
import { useState } from "react";
import {
  Bell,
  ClipboardCheck,
  Ellipsis,
  FileText,
  Info,
  Megaphone,
  Pencil,
  TriangleExclamationPoint,
  type LucideIcon,
} from "lucide-react";

import type { NotificationDto, NotificationType } from "@ams/contracts";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Skeleton,
  toast,
} from "@ams/ui";

import { formatRelative } from "@/lib/format";
import { useMarkNotificationsRead, useNotifications } from "@/lib/query/hooks";

/**
 * The topbar notification bell.
 *
 * Shows the eight most recent notifications — a dropdown is the wrong place for a
 * paginated inbox, so the menu ends with a link to the full page. Each entry
 * carries a *type glyph* as well as its text, so the list is scannable without
 * relying on colour, and an unread entry is marked with both a filled dot and a
 * heavier title.
 *
 * The unread count itself is polled by `useUnreadCount` in the topbar; this menu
 * reads the list only when it is opened, so a closed bell costs nothing.
 */

const TYPE_GLYPHS: Record<NotificationType, LucideIcon> = {
  assessment_published: FileText,
  assessment_corrected: Pencil,
  attendance_shortage: TriangleExclamationPoint,
  attendance_corrected: ClipboardCheck,
  announcement: Megaphone,
  correction_update: Pencil,
  administrative: Info,
  attendance_reminder: ClipboardCheck,
  attendance_digest: ClipboardCheck,
};

const MENU_SIZE = 8;

export function NotificationMenu({ unreadCount }: { readonly unreadCount: number }) {
  const [open, setOpen] = useState(false);
  const notifications = useNotifications({ pageSize: MENU_SIZE, sortBy: "createdAt" });
  const markRead = useMarkNotificationsRead();

  const items: readonly NotificationDto[] = notifications.data?.data ?? [];

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="relative"
          aria-label={
            unreadCount > 0 ? `Notifications, ${String(unreadCount)} unread` : "Notifications"
          }
        >
          <Bell className="size-4" aria-hidden="true" />
          {unreadCount > 0 ? (
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -right-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 font-mono text-[10px] leading-none text-accent-foreground"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          ) : null}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between px-3 py-2">
          <DropdownMenuLabel className="p-0">
            Notifications{unreadCount > 0 ? ` · ${String(unreadCount)} unread` : ""}
          </DropdownMenuLabel>
          {unreadCount > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              className="h-6 px-1.5 text-xs"
              disabled={markRead.isPending}
              onClick={() => {
                markRead.mutate(undefined, {
                  onSuccess: (result) => {
                    toast.success("Notifications marked read", `${String(result.updated)} updated.`);
                  },
                });
              }}
            >
              Mark all read
            </Button>
          ) : null}
        </div>
        <DropdownMenuSeparator className="mx-0 my-0" />

        <div className="max-h-96 overflow-y-auto">
          {notifications.isLoading ? (
            <div className="flex flex-col gap-2 p-3">
              <Skeleton className="w-3/4" />
              <Skeleton className="w-2/3" />
              <Skeleton className="w-4/5" />
            </div>
          ) : null}

          {notifications.isError ? (
            <p className="px-3 py-4 text-xs text-muted-foreground">
              The notification feed could not be loaded. Open the notifications page to retry.
            </p>
          ) : null}

          {!notifications.isLoading && !notifications.isError && items.length === 0 ? (
            <p className="px-3 py-4 text-xs text-muted-foreground">You have no notifications.</p>
          ) : null}

          {items.map((item) => {
            const Glyph = TYPE_GLYPHS[item.type] ?? Info;
            return (
              <DropdownMenuItem
                key={item.id}
                asChild
                className="h-auto items-start gap-2 rounded-none px-3 py-2"
              >
                <Link
                  href={item.link ?? "/notifications"}
                  onClick={() => {
                    if (!item.read) markRead.mutate([item.id]);
                  }}
                >
                  <Glyph className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex items-center gap-1.5">
                      {!item.read ? (
                        <span
                          aria-label="Unread"
                          className="size-1.5 shrink-0 rounded-full bg-accent"
                        />
                      ) : null}
                      <span
                        className={
                          item.read
                            ? "truncate text-sm text-muted-foreground"
                            : "truncate text-sm font-medium text-foreground"
                        }
                      >
                        {item.title}
                      </span>
                    </span>
                    <span className="line-clamp-2 text-xs text-muted-foreground">{item.body}</span>
                    <span className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                      <span>{formatRelative(item.createdAt)}</span>
                      {item.priority === "high" ? <Badge tone="warning">High</Badge> : null}
                    </span>
                  </span>
                </Link>
              </DropdownMenuItem>
            );
          })}
        </div>

        <DropdownMenuSeparator className="mx-0 my-0" />
        <DropdownMenuItem asChild className="justify-center rounded-none py-2">
          <Link href="/notifications" className="justify-center text-sm">
            View all notifications
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Placeholder glyph used when a notification arrives with an unknown type. */
export const UNKNOWN_NOTIFICATION_GLYPH = Ellipsis;
