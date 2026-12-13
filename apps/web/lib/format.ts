import { format, formatDistanceToNowStrict, isValid, parseISO } from "date-fns";

/**
 * Formatting.
 *
 * One module for every date, number and mark the portal renders, for two reasons
 * the brief calls out explicitly:
 *
 *  - **`null` is not zero.** `formatPercentage(null)` returns an em dash, never
 *    "0.0%", and `formatMark(null, 20)` returns an em dash, never "0 / 20". A
 *    class that has not been held is not a zero-percent class, and an ungraded
 *    assessment is not a failed one. Making that impossible at the formatting
 *    layer means no screen can get it wrong by accident.
 *  - **One spelling of every value.** "13 Dec 2026" is written one way across the
 *    dashboards, the tables and the print views.
 *
 * All numbers use the `en-IN` locale, which is the institution's grouping
 * convention (1,23,456). Dates are formatted with an explicit pattern rather than
 * a locale so the output cannot change with the browser's regional settings.
 */

/** The single placeholder for "no value". Never a zero, never an empty cell. */
export const EMPTY_VALUE = "—";

const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parses either an absolute instant (`instantSchema`, with an offset) or a
 * calendar day (`calendarDateSchema`). A calendar day is constructed in local
 * time rather than parsed as UTC midnight, which would render as the previous day
 * for every user west of Greenwich.
 */
export function toDate(value: string | Date | null | undefined): Date | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return isValid(value) ? value : null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (CALENDAR_DATE.test(trimmed)) {
    const [year, month, day] = trimmed.split("-").map(Number);
    if (year === undefined || month === undefined || day === undefined) return null;
    const local = new Date(year, month - 1, day);
    return isValid(local) ? local : null;
  }
  const parsed = parseISO(trimmed);
  return isValid(parsed) ? parsed : null;
}

/** "13 Dec 2026" */
export function formatDate(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, "d MMM yyyy") : EMPTY_VALUE;
}

/** "13 Dec 2026, 14:30" — used where the time of day matters (sessions, audit). */
export function formatDateTime(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, "d MMM yyyy, HH:mm") : EMPTY_VALUE;
}

/** "13 Dec" — for dense table cells where the year is implied by the term. */
export function formatDayMonth(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, "d MMM") : EMPTY_VALUE;
}

/** "Sun, 13 Dec 2026" — used where the weekday is operationally relevant. */
export function formatWeekdayDate(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, "EEE, d MMM yyyy") : EMPTY_VALUE;
}

/** "14:30" */
export function formatTime(value: string | Date | null | undefined): string {
  const date = toDate(value);
  return date ? format(date, "HH:mm") : EMPTY_VALUE;
}

/** "3 days ago", "in 2 hours" */
export function formatRelative(value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return EMPTY_VALUE;
  return formatDistanceToNowStrict(date, { addSuffix: true });
}

/** "13 Dec 2026 – 20 Apr 2027", collapsing gracefully when either end is missing. */
export function formatDateRange(
  start: string | Date | null | undefined,
  end: string | Date | null | undefined,
): string {
  const from = formatDate(start);
  const to = formatDate(end);
  if (from === EMPTY_VALUE && to === EMPTY_VALUE) return EMPTY_VALUE;
  if (from === EMPTY_VALUE) return `Until ${to}`;
  if (to === EMPTY_VALUE) return `From ${from}`;
  return `${from} – ${to}`;
}

/**
 * Percentage with fixed precision. `null` renders the em dash: the API returns
 * `null` — never `0` — when the denominator is zero, and the UI must not
 * reinterpret that as "0% attended".
 */
export function formatPercentage(
  value: number | null | undefined,
  fractionDigits = 1,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY_VALUE;
  return `${value.toFixed(fractionDigits)}%`;
}

/** Two counts side by side: "4 / 6". */
export function formatRatio(
  numerator: number | null | undefined,
  denominator: number | null | undefined,
): string {
  if (numerator === null || numerator === undefined) return EMPTY_VALUE;
  if (denominator === null || denominator === undefined) return formatNumber(numerator);
  return `${formatNumber(numerator)} / ${formatNumber(denominator)}`;
}

/**
 * A mark out of a maximum. `null` marks never become "0 / 20"; callers render the
 * result status label instead (see `ResultStatusIndicator`).
 */
export function formatMark(
  marks: number | null | undefined,
  outOf: number | null | undefined,
): string {
  if (marks === null || marks === undefined || !Number.isFinite(marks)) return EMPTY_VALUE;
  if (outOf === null || outOf === undefined) return formatNumber(marks);
  return `${formatNumber(marks)} / ${formatNumber(outOf)}`;
}

/** Trims trailing zeros: 17 → "17", 17.5 → "17.5". */
export function formatNumber(value: number | null | undefined, maxFractionDigits = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY_VALUE;
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: maxFractionDigits,
    minimumFractionDigits: 0,
  }).format(value);
}

/** Integer counts, with the Indian grouping convention. */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY_VALUE;
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(value);
}

/** Credits: "4" or "1.5". */
export function formatCredits(value: number | null | undefined): string {
  return formatNumber(value, 1);
}

/**
 * A signed difference in percentage points, used for the attendance margin:
 * "+3.2 pp" / "−4.5 pp". A real minus sign rather than a hyphen, so it aligns
 * with the digits in a tabular-figure column.
 */
export function formatPercentagePoints(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return EMPTY_VALUE;
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}${Math.abs(value).toFixed(1)} pp`;
}

/**
 * "Present the next 4 classes consecutively" — the recovery guidance the domain
 * layer computes. Returned as a sentence so the wording lives in one place.
 */
export function formatRecoveryAdvice(classesNeeded: number | null, isRecoverable: boolean): string {
  if (!isRecoverable) return "The requirement cannot be reached this term.";
  if (classesNeeded === null || classesNeeded === 0) return "The requirement is currently met.";
  return `Attend the next ${String(classesNeeded)} ${classesNeeded === 1 ? "class" : "classes"} consecutively.`;
}

/** "3 classes" / "1 class" */
export function formatClassCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return EMPTY_VALUE;
  return `${formatCount(value)} ${value === 1 ? "class" : "classes"}`;
}

/**
 * A coarse description of a session's user agent for the security page.
 *
 * Deliberately coarse: the goal is "is this a device I recognise?", and a full
 * user-agent string is unreadable. An unknown agent is described as unknown
 * rather than guessed at.
 */
export function formatUserAgent(userAgent: string | null | undefined): string {
  if (userAgent === null || userAgent === undefined || userAgent.trim().length === 0) {
    return "Unknown device";
  }
  const ua = userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\//.test(ua)
        ? "Firefox"
        : /Chrome\//.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Unknown browser";
  const platform = /Windows/.test(ua)
    ? "Windows"
    : /Android/.test(ua)
      ? "Android"
      : /iPhone|iPad|iPod/.test(ua)
        ? "iOS"
        : /Mac OS X/.test(ua)
          ? "macOS"
          : /Linux/.test(ua)
            ? "Linux"
            : "unknown platform";
  return `${browser} on ${platform}`;
}

/** "2026-27" style academic year label is authored by the registrar; passthrough. */
export function formatLabel(value: string | null | undefined): string {
  if (value === null || value === undefined || value.trim().length === 0) return EMPTY_VALUE;
  return value;
}
