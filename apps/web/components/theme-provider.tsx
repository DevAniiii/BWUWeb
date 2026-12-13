"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import {
  applyTheme,
  isThemePreference,
  readThemeCookie,
  resolveIsDark,
  THEME_COOKIE,
  writeThemeCookie,
  type ThemePreference,
} from "@/lib/theme";

interface ThemeContextValue {
  readonly preference: ThemePreference;
  readonly resolved: "light" | "dark";
  readonly setPreference: (preference: ThemePreference) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({
  children,
  initialPreference,
}: {
  readonly children: ReactNode;
  readonly initialPreference: ThemePreference;
}) {
  const [preference, setPreferenceState] = useState<ThemePreference>(initialPreference);
  const [systemIsDark, setSystemIsDark] = useState(false);

  useEffect(() => {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemIsDark(query.matches);
    const onChange = (event: MediaQueryListEvent) => {
      setSystemIsDark(event.matches);
    };
    query.addEventListener("change", onChange);
    return () => {
      query.removeEventListener("change", onChange);
    };
  }, []);

  useEffect(() => {
    if (isThemePreference(readThemeCookie())) return;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(THEME_COOKIE);
    } catch {
      stored = null;
    }
    if (isThemePreference(stored) && stored !== preference) setPreferenceState(stored);
  }, [preference]);

  const setPreference = useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    applyTheme(next);
    writeThemeCookie(next);
    try {
      window.localStorage.setItem(THEME_COOKIE, next);
    } catch {
      void 0;
    }
  }, []);

  useEffect(() => {
    if (preference !== "system") return;
    applyTheme("system");
  }, [preference, systemIsDark]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      preference,
      resolved: (preference === "system" ? systemIsDark : resolveIsDark(preference))
        ? "dark"
        : "light",
      setPreference,
    }),
    [preference, systemIsDark, setPreference],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (context === null) {
    throw new Error("useTheme must be used inside <ThemeProvider>.");
  }
  return context;
}
