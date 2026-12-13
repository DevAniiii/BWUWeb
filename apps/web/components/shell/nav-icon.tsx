"use client";

import {
  Bell,
  BookOpen,
  Building2,
  CalendarRange,
  CircleUser,
  ClipboardCheck,
  ClipboardList,
  FileText,
  Gauge,
  GraduationCap,
  History,
  Layers,
  ListChecks,
  Megaphone,
  Settings,
  Users,
} from "lucide-react";

import type { NavIconName } from "@/lib/navigation";

/**
 * Resolves a navigation icon by name.
 *
 * The icon cannot be passed as a component reference from the shell layout, because that
 * layout is a Server Component and a function cannot be serialised across the
 * server/client boundary — Next rejects it with "Functions cannot be passed directly to
 * Client Components". A name is a string, so it crosses cleanly, and the mapping lives
 * here next to the components it imports.
 *
 * The icon is always `aria-hidden`: every navigation item already has a visible text
 * label, so announcing the icon as well would duplicate it for a screen-reader user.
 */
const ICONS = {
  gauge: Gauge,
  "clipboard-check": ClipboardCheck,
  "list-checks": ListChecks,
  "file-text": FileText,
  "book-open": BookOpen,
  megaphone: Megaphone,
  bell: Bell,
  "circle-user": CircleUser,
  settings: Settings,
  users: Users,
  building: Building2,
  "calendar-range": CalendarRange,
  layers: Layers,
  "clipboard-list": ClipboardList,
  history: History,
  "graduation-cap": GraduationCap,
} as const;

export function NavIcon({ name, className }: { readonly name: NavIconName; readonly className?: string }) {
  const Icon = ICONS[name] ?? Gauge;
  return <Icon className={className} aria-hidden="true" />;
}
