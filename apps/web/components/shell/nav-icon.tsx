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
