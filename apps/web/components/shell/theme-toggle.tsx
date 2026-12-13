"use client";

import { Moon, Sun } from "lucide-react";

import { Button, Tooltip } from "@ams/ui";

import { useTheme } from "@/components/theme-provider";

/**
 * Theme toggle.
 *
 * A two-state button rather than a three-item menu: the topbar is the wrong place
 * for a preference panel, and the only decision a user makes here is "lighter or
 * darker right now". The full light/dark/system choice lives on the settings page.
 * Choosing a side here switches the preference from "system" to an explicit value,
 * which is what the user is asking for by pressing it.
 */
export function ThemeToggle() {
  const { resolved, setPreference } = useTheme();
  const next = resolved === "dark" ? "light" : "dark";

  return (
    <Tooltip content={next === "dark" ? "Switch to the dark theme" : "Switch to the light theme"}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={next === "dark" ? "Switch to the dark theme" : "Switch to the light theme"}
        onClick={() => {
          setPreference(next);
        }}
      >
        {resolved === "dark" ? (
          <Sun className="size-4" aria-hidden="true" />
        ) : (
          <Moon className="size-4" aria-hidden="true" />
        )}
      </Button>
    </Tooltip>
  );
}
