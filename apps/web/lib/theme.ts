export const THEME_COOKIE = "ams_theme";
export const SIDEBAR_COOKIE = "ams_sidebar";

export const THEME_PREFERENCES = ["light", "dark", "system"] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const SIDEBAR_STATES = ["expanded", "collapsed"] as const;
export type SidebarState = (typeof SIDEBAR_STATES)[number];

export function isThemePreference(value: string | null | undefined): value is ThemePreference {
  return value === "light" || value === "dark" || value === "system";
}

export const THEME_INIT_SCRIPT = `(function(){try{
var name=${JSON.stringify(THEME_COOKIE)};
var match=document.cookie.match(new RegExp("(?:^|; )"+name+"=([^;]*)"));
var stored=match?decodeURIComponent(match[1]):null;
try{if(!stored){stored=window.localStorage.getItem(name);}}catch(e){}
var pref=stored==="light"||stored==="dark"?stored:"system";
var dark=pref==="dark"||(pref==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);
var root=document.documentElement;
root.classList.toggle("dark",dark);
root.style.colorScheme=dark?"dark":"light";
root.dataset.theme=pref;
}catch(e){}})();`;

export function writeThemeCookie(preference: ThemePreference): void {
  if (typeof document === "undefined") return;
  document.cookie = `${THEME_COOKIE}=${preference}; path=/; max-age=31536000; samesite=lax`;
}

export function readThemeCookie(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${THEME_COOKIE}=([^;]*)`));
  return match?.[1] === undefined ? null : decodeURIComponent(match[1]);
}

export function resolveIsDark(preference: ThemePreference): boolean {
  if (preference === "dark") return true;
  if (preference === "light") return false;
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function applyTheme(preference: ThemePreference): void {
  if (typeof document === "undefined") return;
  const dark = resolveIsDark(preference);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
  document.documentElement.dataset["theme"] = preference;
}
