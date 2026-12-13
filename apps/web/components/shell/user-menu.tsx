"use client";

import Link from "next/link";
import { ChevronDown, CircleUser, LogOut, Settings } from "lucide-react";
import { useState } from "react";

import type { SessionUserDto } from "@ams/contracts";
import {
  Avatar,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  toast,
} from "@ams/ui";

import { useLogout } from "@/lib/query/hooks";

export function UserMenu({ user }: { readonly user: SessionUserDto }) {
  const logout = useLogout();
  const [open, setOpen] = useState(false);

  const identifier = user.enrollmentNumber ?? user.employeeCode ?? user.email ?? "";
  const roleLabel =
    user.primaryRole === "student" ? "Student" : user.primaryRole === "faculty" ? "Faculty" : "Administrator";

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 gap-2 px-1.5"
          aria-label={`Account menu for ${user.name}`}
        >
          <Avatar src={user.photoUrl} name={user.name} size="sm" />
          <span className="hidden max-w-32 truncate text-sm sm:inline">{user.name}</span>
          <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>Signed in</DropdownMenuLabel>
        <div className="px-2 pt-0.5 pb-2">
          <p className="truncate text-sm font-medium text-foreground">{user.name}</p>
          {identifier ? <p className="truncate font-mono text-xs text-muted-foreground">{identifier}</p> : null}
          <p className="mt-0.5 text-2xs tracking-wide text-muted-foreground uppercase">{roleLabel}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/profile">
            <CircleUser aria-hidden="true" />
            Profile
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link href="/settings">
            <Settings aria-hidden="true" />
            Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={logout.isPending}
          onSelect={(event) => {
            event.preventDefault();
            logout.mutate(undefined, {
              onError: (error) => {
                toast.error("Sign out failed", error.message);
              },
            });
          }}
        >
          <LogOut aria-hidden="true" />
          {logout.isPending ? "Signing out…" : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
