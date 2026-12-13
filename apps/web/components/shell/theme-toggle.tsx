"use client";

import { Moon, Sun } from "lucide-react";

import { Button, Tooltip } from "@ams/ui";

import { useTheme } from "@/components/theme-provider";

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
