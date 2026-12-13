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

/**
 * Theme preference, as a `class` on `<html>`.
 *
 * The initial value is supplied by the server from the same cookie the pre-paint
 * script reads, so the toggle's label and the page's actual appearance agree on
 * the first render and hydration cannot mismatch. The script has already applied
 * the class before paint; this provider only keeps React in step with it and
 * persists subsequent changes to both the cookie and `localStorage`.
 */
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

  // "System" must follow the OS while the page is open, not only at load.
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

  // Hydration safety: if the cookie was absent but `localStorage` held a
  // preference, the inline script used the localStorage value. Adopt it on mount.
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
      // Storage can be unavailable; the cookie already carries the preference.
    }
  }, []);

  // Reacts to an OS change only while the preference is "system".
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
